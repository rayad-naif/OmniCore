'use strict';

/**
 * workflows/service.js — automation: a trigger, then steps in order.
 *
 *   workflows          name, status draft | active | paused, trigger { type, filters }, steps [{ type, config }]
 *   workflow_runs      one person going through a workflow; keeps its own copy of the steps,
 *                      the step it is on, and when to continue after a wait
 *   workflow_run_logs  what each step did (ok | skipped | failed | stopped)
 *
 * Events from lib/events start runs. A worker resumes runs whose wait is over.
 * Loop guards: a person enters a workflow once unless re-entry is on, and never
 * twice within 30 seconds; a run stops after 50 steps.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const events = require('../lib/events');
const logger = require('../utils/logger');
const { TRIGGERS, STEPS, MERGE_TAGS, TEMPLATES } = require('./catalog');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const text = (v, max = 200) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const MAX_STEPS = 40;
const MAX_STEPS_PER_RUN = 50;
const LEASE = "interval '5 minutes'";

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `CREATE TABLE IF NOT EXISTS workflows (
           id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id     UUID NOT NULL,
           name          TEXT NOT NULL,
           status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused')),
           trigger       JSONB NOT NULL DEFAULT '{}',
           steps         JSONB NOT NULL DEFAULT '[]',
           allow_reentry BOOLEAN NOT NULL DEFAULT false,
           created_by    UUID,
           created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_workflows_active ON workflows (tenant_id, (trigger->>'type')) WHERE status = 'active';
         CREATE TABLE IF NOT EXISTS workflow_runs (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           workflow_id    UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
           visitor_id     UUID,
           opportunity_id UUID,
           context        JSONB NOT NULL DEFAULT '{}',
           steps          JSONB NOT NULL DEFAULT '[]',
           step_index     INTEGER NOT NULL DEFAULT 0,
           status         TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','waiting','completed','stopped','failed','cancelled')),
           next_run_at    TIMESTAMPTZ,
           error          TEXT,
           created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           finished_at    TIMESTAMPTZ
         );
         CREATE INDEX IF NOT EXISTS idx_wf_runs_due ON workflow_runs (next_run_at) WHERE status IN ('running','waiting');
         CREATE INDEX IF NOT EXISTS idx_wf_runs_wf ON workflow_runs (workflow_id, created_at DESC);
         CREATE INDEX IF NOT EXISTS idx_wf_runs_person ON workflow_runs (workflow_id, visitor_id);
         CREATE TABLE IF NOT EXISTS workflow_run_logs (
           id          BIGSERIAL PRIMARY KEY,
           run_id      UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
           step_index  INTEGER NOT NULL,
           step_type   TEXT NOT NULL,
           result      TEXT NOT NULL,
           detail      TEXT NOT NULL DEFAULT '',
           created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_wf_logs ON workflow_run_logs (run_id, id);`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

// ── Validation ───────────────────────────────────────────────────────────────
function cleanConfig(def, config = {}) {
  const out = {};
  for (const f of def.fields) {
    let v = config?.[f.key];
    if (v == null || v === '') continue;
    if (f.type === 'number') {
      v = Number(v);
      if (!Number.isFinite(v)) continue;
    } else if (f.type === 'select') {
      if (!f.options.some(([k]) => k === v)) continue;
    } else if (['pipeline', 'stage', 'calendar'].includes(f.type)) {
      if (!isId(v)) continue;
    } else if (f.type === 'agent') {
      if (!isId(v) && v !== 'owner') continue;
    } else if (f.type === 'tag') v = text(v, 40).toLowerCase();
    else if (f.type === 'channel') {
      if (!['sms', 'whatsapp', 'messenger', 'instagram'].includes(v)) continue;
    } else v = text(v, f.type === 'textarea' ? 4000 : 500);
    out[f.key] = v;
  }
  return out;
}

function cleanTrigger(t = {}) {
  const def = TRIGGERS[t.type];
  if (!def) return { type: '', filters: {} };
  return { type: t.type, filters: cleanConfig(def, t.filters) };
}

function cleanSteps(list) {
  const steps = (Array.isArray(list) ? list : [])
    .slice(0, MAX_STEPS)
    .filter((s) => STEPS[s?.type]);
  return steps.map((s) => ({
    id: isId(s.id) ? s.id : crypto.randomUUID(),
    type: s.type,
    config: cleanConfig(STEPS[s.type], s.config),
  }));
}

/** Problems that stop a workflow being switched on, in plain words. */
function problems(w) {
  const out = [];
  if (!TRIGGERS[w.trigger?.type]) out.push('Choose a trigger');
  else
    for (const f of TRIGGERS[w.trigger.type].fields)
      if (f.required && w.trigger.filters?.[f.key] == null)
        out.push(`Trigger: fill in “${f.label}”`);
  if (!w.steps?.length) out.push('Add at least one step');
  (w.steps || []).forEach((s, i) => {
    for (const f of STEPS[s.type].fields)
      if (f.required && s.config?.[f.key] == null)
        out.push(
          `Step ${i + 1} (${STEPS[s.type].label}): fill in “${f.label}”`,
        );
    if (
      s.type === 'webhook' &&
      s.config.url &&
      !/^https:\/\//i.test(s.config.url)
    )
      out.push(`Step ${i + 1}: the webhook URL must start with https://`);
    if (
      s.type === 'wait' &&
      s.config.amount != null &&
      !(s.config.amount > 0 && waitMs(s.config) <= 365 * 86_400_000)
    )
      out.push(`Step ${i + 1}: wait between 1 minute and 365 days`);
  });
  return out;
}

const waitMs = (c) =>
  Number(c.amount) *
  ({ minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[c.unit] || 60_000);

// ── Workflows ────────────────────────────────────────────────────────────────
async function list(tenantId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT w.id, w.name, w.status, w.trigger, jsonb_array_length(w.steps) AS step_count, w.updated_at,
            (SELECT count(*)::int FROM workflow_runs r WHERE r.workflow_id = w.id) AS runs,
            (SELECT count(*)::int FROM workflow_runs r WHERE r.workflow_id = w.id AND r.status IN ('running','waiting')) AS active_runs
       FROM workflows w WHERE w.tenant_id = $1 ORDER BY w.updated_at DESC`,
    [tenantId],
  );
  return rows;
}

async function get(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM workflows WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function create(tenantId, agentId, b) {
  await ensureSchema();
  const tpl = TEMPLATES.find((t) => t.key === b.template);
  const name = text(b.name, 120) || tpl?.name || 'Untitled workflow';
  const { rows } = await pool.query(
    `INSERT INTO workflows (tenant_id, name, trigger, steps, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [
      tenantId,
      name,
      JSON.stringify(cleanTrigger(b.trigger || tpl?.trigger)),
      JSON.stringify(cleanSteps(b.steps || tpl?.steps)),
      agentId || null,
    ],
  );
  return rows[0];
}

async function update(tenantId, id, b) {
  const w = await get(tenantId, id);
  if (!w) throw httpError(404, 'Workflow not found');
  const next = {
    name: b.name !== undefined ? text(b.name, 120) || w.name : w.name,
    trigger: b.trigger !== undefined ? cleanTrigger(b.trigger) : w.trigger,
    steps: b.steps !== undefined ? cleanSteps(b.steps) : w.steps,
    allow_reentry:
      b.allow_reentry !== undefined
        ? Boolean(b.allow_reentry)
        : w.allow_reentry,
  };
  // An active workflow must stay valid; edits that break it are refused.
  if (w.status === 'active') {
    const p = problems(next);
    if (p.length)
      throw httpError(400, `Pause the workflow first, or fix: ${p.join('; ')}`);
  }
  const { rows } = await pool.query(
    `UPDATE workflows SET name = $3, trigger = $4, steps = $5, allow_reentry = $6, updated_at = NOW() WHERE tenant_id = $1 AND id = $2 RETURNING *`,
    [
      tenantId,
      id,
      next.name,
      JSON.stringify(next.trigger),
      JSON.stringify(next.steps),
      next.allow_reentry,
    ],
  );
  return rows[0];
}

async function setStatus(tenantId, id, status) {
  const w = await get(tenantId, id);
  if (!w) throw httpError(404, 'Workflow not found');
  if (!['active', 'paused', 'draft'].includes(status))
    throw httpError(400, 'Unknown status');
  if (status === 'active') {
    const p = problems(w);
    if (p.length) throw httpError(400, p.join('; '));
  }
  const { rows } = await pool.query(
    `UPDATE workflows SET status = $3, updated_at = NOW() WHERE tenant_id = $1 AND id = $2 RETURNING *`,
    [tenantId, id, status],
  );
  return rows[0];
}

async function remove(tenantId, id) {
  if (!isId(id)) throw httpError(404, 'Workflow not found');
  const { rowCount } = await pool.query(
    `DELETE FROM workflows WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'Workflow not found');
}

async function runs(tenantId, workflowId, { limit = 50 } = {}) {
  if (!(await get(tenantId, workflowId)))
    throw httpError(404, 'Workflow not found');
  const { rows } = await pool.query(
    `SELECT r.id, r.status, r.step_index, jsonb_array_length(r.steps) AS step_count, r.next_run_at, r.error, r.created_at, r.finished_at,
            r.visitor_id, COALESCE(v.display_name, v.email, v.phone) AS contact_name,
            COALESCE((SELECT json_agg(json_build_object('step_index', l.step_index, 'step_type', l.step_type, 'result', l.result, 'detail', l.detail, 'at', l.created_at) ORDER BY l.id)
                      FROM workflow_run_logs l WHERE l.run_id = r.id), '[]') AS logs
       FROM workflow_runs r LEFT JOIN visitors v ON v.id = r.visitor_id
      WHERE r.workflow_id = $1 ORDER BY r.created_at DESC LIMIT $2`,
    [workflowId, Math.min(200, Number(limit) || 50)],
  );
  return rows;
}

async function cancelRun(tenantId, runId) {
  if (!isId(runId)) throw httpError(404, 'Run not found');
  const { rows } = await pool.query(
    `UPDATE workflow_runs SET status = 'cancelled', finished_at = NOW(), next_run_at = NULL, updated_at = NOW()
      WHERE tenant_id = $1 AND id = $2 AND status IN ('running','waiting') RETURNING id`,
    [tenantId, runId],
  );
  if (!rows.length) throw httpError(404, 'Run not found or already finished');
}

// ── Starting runs ────────────────────────────────────────────────────────────
function matches(trigger, event) {
  const f = trigger.filters || {};
  const d = event.data || {};
  if (f.tag && f.tag !== d.tag) return false;
  if (f.pipeline_id && f.pipeline_id !== d.pipeline_id) return false;
  if (f.stage_id && f.stage_id !== d.stage_id) return false;
  if (f.channel && f.channel !== d.channel) return false;
  if (f.calendar_id && f.calendar_id !== d.calendar_id) return false;
  if (
    f.form &&
    String(f.form).toLowerCase() !== String(d.form || '').toLowerCase()
  )
    return false;
  return true;
}

async function visitorFor(tenantId, data) {
  if (isId(data.visitor_id)) return data.visitor_id;
  if (isId(data.opportunity_id)) {
    const { rows } = await pool
      .query(
        `SELECT visitor_id FROM crm_opportunities WHERE tenant_id = $1 AND id = $2`,
        [tenantId, data.opportunity_id],
      )
      .catch(() => ({ rows: [] }));
    if (rows[0]?.visitor_id) return rows[0].visitor_id;
  }
  if (data.email) {
    const { rows } = await pool.query(
      `SELECT id FROM visitors WHERE tenant_id = $1 AND lower(email) = lower($2) ORDER BY last_seen_at DESC LIMIT 1`,
      [tenantId, data.email],
    );
    if (rows[0]) return rows[0].id;
  }
  return null;
}

async function startRun(w, { visitorId, opportunityId, context }) {
  if (visitorId) {
    const { rows } = await pool.query(
      `SELECT bool_or(TRUE) AS any, bool_or(created_at > NOW() - interval '30 seconds') AS recent FROM workflow_runs WHERE workflow_id = $1 AND visitor_id = $2`,
      [w.id, visitorId],
    );
    if (rows[0]?.recent || (rows[0]?.any && !w.allow_reentry)) return null;
  }
  const { rows } = await pool.query(
    `INSERT INTO workflow_runs (tenant_id, workflow_id, visitor_id, opportunity_id, context, steps, status, next_run_at)
     VALUES ($1,$2,$3,$4,$5,$6,'running',NOW() + ${LEASE}) RETURNING id`,
    [
      w.tenant_id,
      w.id,
      visitorId || null,
      opportunityId || null,
      JSON.stringify(context || {}),
      JSON.stringify(w.steps),
    ],
  );
  return rows[0].id;
}

/** lib/events listener: starts every active workflow this event triggers. */
async function onEvent(event) {
  if (!TRIGGERS[event.type] || event.type === 'manual') return [];
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT * FROM workflows WHERE tenant_id = $1 AND status = 'active' AND trigger->>'type' = $2`,
    [event.tenantId, event.type],
  );
  const started = [];
  for (const w of rows) {
    if (!matches(w.trigger, event)) continue;
    const visitorId = await visitorFor(event.tenantId, event.data || {});
    const runId = await startRun(w, {
      visitorId,
      opportunityId: isId(event.data?.opportunity_id)
        ? event.data.opportunity_id
        : null,
      context: { event: event.type, ...event.data },
    });
    if (runId) {
      started.push(runId);
      await require('./engine').process(runId);
    }
  }
  return started;
}

/** Starts a workflow by hand for one contact (also "test run"). */
async function startManually(tenantId, workflowId, visitorId) {
  const w = await get(tenantId, workflowId);
  if (!w) throw httpError(404, 'Workflow not found');
  const p = problems({
    ...w,
    trigger: TRIGGERS[w.trigger?.type]
      ? w.trigger
      : { type: 'manual', filters: {} },
  });
  if (p.filter((x) => !x.startsWith('Trigger')).length)
    throw httpError(400, p.join('; '));
  if (!isId(visitorId)) throw httpError(400, 'Choose a contact');
  const { rows } = await pool.query(
    `SELECT id FROM visitors WHERE tenant_id = $1 AND id = $2`,
    [tenantId, visitorId],
  );
  if (!rows.length) throw httpError(400, 'Contact not found');
  const { rows: open } = await pool
    .query(
      `SELECT id FROM crm_opportunities WHERE tenant_id = $1 AND visitor_id = $2 AND status = 'open' ORDER BY updated_at DESC LIMIT 1`,
      [tenantId, visitorId],
    )
    .catch(() => ({ rows: [] }));
  const { rows: run } = await pool.query(
    `INSERT INTO workflow_runs (tenant_id, workflow_id, visitor_id, opportunity_id, context, steps, status, next_run_at)
     VALUES ($1,$2,$3,$4,$5,$6,'running',NOW() + ${LEASE}) RETURNING id`,
    [
      tenantId,
      w.id,
      visitorId,
      open[0]?.id || null,
      JSON.stringify({ event: 'manual' }),
      JSON.stringify(w.steps),
    ],
  );
  await require('./engine').process(run[0].id);
  return (await runs(tenantId, w.id, { limit: 1 }))[0];
}

// ── Worker ───────────────────────────────────────────────────────────────────
let timer = null;
async function tick() {
  await ensureSchema();
  const { rows } = await pool.query(
    `UPDATE workflow_runs SET status = 'running', next_run_at = NOW() + ${LEASE}, updated_at = NOW()
      WHERE id IN (SELECT id FROM workflow_runs WHERE status IN ('waiting','running') AND next_run_at <= NOW()
                    ORDER BY next_run_at LIMIT 25 FOR UPDATE SKIP LOCKED)
      RETURNING id`,
  );
  for (const r of rows)
    await require('./engine')
      .process(r.id)
      .catch((err) => logger.error({ err }, 'workflow_run_failed'));
  return rows.length;
}

function startWorker() {
  if (timer || process.env.WORKFLOW_WORKER === 'off') return;
  events.on((e) =>
    onEvent(e).catch((err) =>
      logger.error({ err, type: e.type }, 'workflow_trigger_failed'),
    ),
  );
  // Payments announce themselves through their own hook list.
  require('../payments/service').onPaymentEvent(async (tenantId, tx, event) => {
    if (
      event === 'confirmed' ||
      (event === 'recorded' && tx.status === 'succeeded')
    )
      events.emit(tenantId, 'payment.received', {
        payment_id: tx.id,
        amount: Number(tx.amount),
        currency: tx.currency,
        email: tx.customer_email || '',
      });
  });
  timer = setInterval(
    () =>
      void tick().catch((err) => logger.error({ err }, 'workflow_tick_failed')),
    15_000,
  );
  timer.unref?.();
  logger.info('workflow_worker_started');
}

function catalog() {
  return {
    triggers: TRIGGERS,
    steps: STEPS,
    merge_tags: MERGE_TAGS,
    templates: TEMPLATES.map(({ key, name, description }) => ({
      key,
      name,
      description,
    })),
  };
}

module.exports = {
  ensureSchema,
  httpError,
  isId,
  cleanConfig,
  cleanTrigger,
  cleanSteps,
  problems,
  waitMs,
  matches,
  list,
  get,
  create,
  update,
  setStatus,
  remove,
  runs,
  cancelRun,
  onEvent,
  startManually,
  tick,
  startWorker,
  catalog,
  MAX_STEPS_PER_RUN,
};
