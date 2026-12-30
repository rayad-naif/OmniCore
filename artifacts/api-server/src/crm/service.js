'use strict';

/**
 * crm/service.js — pipelines, deals (opportunities), tasks and contact tags.
 *
 *   crm_pipelines      a workspace's sales pipelines (currency per pipeline)
 *   crm_stages         ordered stages with a win probability
 *   crm_opportunities  deals: contact, value (minor units), owner, status open | won | lost
 *   crm_activities     each deal's timeline (created, stage moves, notes, won / lost…)
 *   crm_tasks          follow-ups on a deal or a contact, with a due date and assignee
 *   visitors.tags      contact tags
 *
 * Changes are announced on lib/events for automation.
 */

const { pool } = require('../lib/db');
const events = require('../lib/events');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const text = (v, max = 200) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const CURRENCIES = [
  'USD',
  'PKR',
  'EUR',
  'GBP',
  'AED',
  'SAR',
  'INR',
  'CAD',
  'AUD',
  'BDT',
  'QAR',
  'KWD',
  'OMR',
  'TRY',
  'MYR',
  'SGD',
];
const DEFAULT_STAGES = [
  { name: 'New lead', probability: 10, color: 'sky' },
  { name: 'Contacted', probability: 25, color: 'indigo' },
  { name: 'Qualified', probability: 50, color: 'violet' },
  { name: 'Proposal sent', probability: 75, color: 'amber' },
  { name: 'Negotiation', probability: 90, color: 'emerald' },
];
const COLORS = [
  'slate',
  'sky',
  'indigo',
  'violet',
  'amber',
  'emerald',
  'rose',
  'teal',
];

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `CREATE TABLE IF NOT EXISTS crm_pipelines (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           name       TEXT NOT NULL,
           currency   TEXT NOT NULL DEFAULT 'USD',
           position   INTEGER NOT NULL DEFAULT 0,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_crm_pipelines_tenant ON crm_pipelines (tenant_id, position);
         CREATE TABLE IF NOT EXISTS crm_stages (
           id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           pipeline_id UUID NOT NULL REFERENCES crm_pipelines(id) ON DELETE CASCADE,
           name        TEXT NOT NULL,
           probability INTEGER NOT NULL DEFAULT 0 CHECK (probability BETWEEN 0 AND 100),
           color       TEXT NOT NULL DEFAULT 'slate',
           position    INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS idx_crm_stages_pipeline ON crm_stages (pipeline_id, position);
         CREATE TABLE IF NOT EXISTS crm_opportunities (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           pipeline_id    UUID NOT NULL REFERENCES crm_pipelines(id) ON DELETE CASCADE,
           stage_id       UUID NOT NULL REFERENCES crm_stages(id),
           visitor_id     UUID,
           name           TEXT NOT NULL,
           value_minor    BIGINT NOT NULL DEFAULT 0,
           status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')),
           lost_reason    TEXT,
           owner_id       UUID,
           source         TEXT NOT NULL DEFAULT '',
           expected_close DATE,
           notes          TEXT NOT NULL DEFAULT '',
           position       DOUBLE PRECISION NOT NULL DEFAULT 0,
           created_by     UUID,
           created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           closed_at      TIMESTAMPTZ
         );
         CREATE INDEX IF NOT EXISTS idx_crm_opps ON crm_opportunities (tenant_id, pipeline_id, status);
         CREATE INDEX IF NOT EXISTS idx_crm_opps_visitor ON crm_opportunities (visitor_id) WHERE visitor_id IS NOT NULL;
         CREATE TABLE IF NOT EXISTS crm_activities (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           opportunity_id UUID NOT NULL REFERENCES crm_opportunities(id) ON DELETE CASCADE,
           agent_id       UUID,
           kind           TEXT NOT NULL,
           body           TEXT NOT NULL DEFAULT '',
           created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_crm_activities ON crm_activities (opportunity_id, created_at DESC);
         CREATE TABLE IF NOT EXISTS crm_tasks (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           opportunity_id UUID REFERENCES crm_opportunities(id) ON DELETE CASCADE,
           visitor_id     UUID,
           title          TEXT NOT NULL,
           due_at         TIMESTAMPTZ,
           assigned_to    UUID,
           done_at        TIMESTAMPTZ,
           created_by     UUID,
           created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_crm_tasks ON crm_tasks (tenant_id, done_at, due_at);
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS phone TEXT;
         CREATE INDEX IF NOT EXISTS idx_visitors_tags ON visitors USING GIN (tags);`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

// ── Money and tags ───────────────────────────────────────────────────────────
/** "1,250.50" / 1250.5 → 125050 (minor units). */
function toMinor(v) {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.round(n * 100), 1e15);
}

/** Lower-cases, trims and de-duplicates tags (max 30 per contact, 40 chars each). */
function cleanTags(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : String(list || '').split(',')) {
    const v = String(t || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .slice(0, 40);
    if (v && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 30);
}

// ── Pipelines ────────────────────────────────────────────────────────────────
async function pipelines(tenantId) {
  await ensureSchema();
  let { rows } = await pool.query(
    `SELECT * FROM crm_pipelines WHERE tenant_id = $1 ORDER BY position, created_at`,
    [tenantId],
  );
  if (!rows.length) {
    await createPipeline(tenantId, {
      name: 'Sales pipeline',
      stages: DEFAULT_STAGES,
    });
    ({ rows } = await pool.query(
      `SELECT * FROM crm_pipelines WHERE tenant_id = $1 ORDER BY position, created_at`,
      [tenantId],
    ));
  }
  const { rows: stages } = await pool.query(
    `SELECT s.* FROM crm_stages s JOIN crm_pipelines p ON p.id = s.pipeline_id WHERE p.tenant_id = $1 ORDER BY s.position`,
    [tenantId],
  );
  return rows.map((p) => ({
    ...p,
    stages: stages.filter((s) => s.pipeline_id === p.id),
  }));
}

function cleanStages(list) {
  const stages = (Array.isArray(list) ? list : [])
    .map((s) => ({
      id: isId(s?.id) ? s.id : null,
      name: text(s?.name, 60),
      probability: Math.max(
        0,
        Math.min(100, Math.round(Number(s?.probability) || 0)),
      ),
      color: COLORS.includes(s?.color) ? s.color : 'slate',
    }))
    .filter((s) => s.name);
  if (!stages.length)
    throw httpError(400, 'A pipeline needs at least one stage');
  if (stages.length > 20)
    throw httpError(400, 'A pipeline can have up to 20 stages');
  return stages;
}

async function createPipeline(tenantId, b) {
  const name = text(b.name, 80);
  if (!name) throw httpError(400, 'Name the pipeline');
  const stages = cleanStages(b.stages?.length ? b.stages : DEFAULT_STAGES);
  const currency = CURRENCIES.includes(b.currency) ? b.currency : 'USD';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO crm_pipelines (tenant_id, name, currency, position)
       VALUES ($1,$2,$3,(SELECT COALESCE(MAX(position),0)+1 FROM crm_pipelines WHERE tenant_id = $1)) RETURNING *`,
      [tenantId, name, currency],
    );
    for (const [i, s] of stages.entries())
      await client.query(
        `INSERT INTO crm_stages (pipeline_id, name, probability, color, position) VALUES ($1,$2,$3,$4,$5)`,
        [rows[0].id, s.name, s.probability, s.color, i],
      );
    await client.query('COMMIT');
    return rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function pipelineRow(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM crm_pipelines WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

/**
 * Renames, re-orders, adds and removes stages. A removed stage's open deals
 * move to `move_to` (a remaining stage), or the first stage.
 */
async function updatePipeline(tenantId, id, b) {
  const p = await pipelineRow(tenantId, id);
  if (!p) throw httpError(404, 'Pipeline not found');
  const name = b.name !== undefined ? text(b.name, 80) : p.name;
  if (!name) throw httpError(400, 'Name the pipeline');
  const currency = CURRENCIES.includes(b.currency) ? b.currency : p.currency;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE crm_pipelines SET name = $2, currency = $3 WHERE id = $1`,
      [id, name, currency],
    );
    if (Array.isArray(b.stages)) {
      const stages = cleanStages(b.stages);
      const { rows: current } = await client.query(
        `SELECT id FROM crm_stages WHERE pipeline_id = $1`,
        [id],
      );
      const currentIds = new Set(current.map((r) => r.id));
      const kept = [];
      for (const [i, s] of stages.entries()) {
        if (s.id && currentIds.has(s.id)) {
          await client.query(
            `UPDATE crm_stages SET name = $2, probability = $3, color = $4, position = $5 WHERE id = $1`,
            [s.id, s.name, s.probability, s.color, i],
          );
          kept.push(s.id);
        } else {
          const { rows } = await client.query(
            `INSERT INTO crm_stages (pipeline_id, name, probability, color, position) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
            [id, s.name, s.probability, s.color, i],
          );
          kept.push(rows[0].id);
        }
      }
      const removed = [...currentIds].filter((x) => !kept.includes(x));
      if (removed.length) {
        const target = kept.includes(b.move_to) ? b.move_to : kept[0];
        await client.query(
          `UPDATE crm_opportunities SET stage_id = $2, updated_at = NOW() WHERE stage_id = ANY($1::uuid[])`,
          [removed, target],
        );
        await client.query(
          `DELETE FROM crm_stages WHERE id = ANY($1::uuid[])`,
          [removed],
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return (await pipelines(tenantId)).find((x) => x.id === id);
}

async function deletePipeline(tenantId, id) {
  const p = await pipelineRow(tenantId, id);
  if (!p) throw httpError(404, 'Pipeline not found');
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM crm_pipelines WHERE tenant_id = $1`,
    [tenantId],
  );
  if (rows[0].n <= 1) throw httpError(400, 'Keep at least one pipeline');
  const { rows: open } = await pool.query(
    `SELECT count(*)::int AS n FROM crm_opportunities WHERE pipeline_id = $1 AND status = 'open'`,
    [id],
  );
  if (open[0].n)
    throw httpError(
      409,
      `This pipeline still has ${open[0].n} open ${open[0].n === 1 ? 'deal' : 'deals'}. Move or close them first.`,
    );
  await pool.query(`DELETE FROM crm_pipelines WHERE id = $1`, [id]);
}

// ── Contacts ─────────────────────────────────────────────────────────────────
async function contactRow(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT id, COALESCE(display_name, email, phone, 'Visitor') AS name, email, phone, tags FROM visitors WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function searchContacts(tenantId, { q = '', tag = '', limit = 25 } = {}) {
  await ensureSchema();
  const term = text(q, 100);
  const params = [tenantId];
  const where = ['tenant_id = $1'];
  if (term) {
    params.push(`%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    where.push(
      `(display_name ILIKE $${params.length} OR email ILIKE $${params.length} OR phone ILIKE $${params.length})`,
    );
  }
  const t = cleanTags([tag])[0];
  if (t) {
    params.push(t);
    where.push(`$${params.length} = ANY(tags)`);
  }
  params.push(Math.min(100, Number(limit) || 25));
  const { rows } = await pool.query(
    `SELECT id, COALESCE(display_name, email, phone, 'Visitor') AS name, email, phone, tags, last_seen_at
       FROM visitors WHERE ${where.join(' AND ')} ORDER BY last_seen_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows;
}

/** Creates a contact from a name / email / phone, or returns the one with that email or phone. */
async function findOrCreateContact(tenantId, c) {
  const name = text(c?.name, 120);
  const email = text(c?.email, 200).toLowerCase();
  const phone = text(c?.phone, 30);
  const source = c?.source === 'phone' ? 'phone' : 'crm';
  if (!name && !email && !phone) return null;
  if (email || phone) {
    const { rows } = await pool.query(
      `SELECT id FROM visitors WHERE tenant_id = $1 AND (($2 <> '' AND lower(email) = $2) OR ($3 <> '' AND phone = $3)) ORDER BY last_seen_at DESC LIMIT 1`,
      [tenantId, email, phone],
    );
    if (rows[0]) return rows[0].id;
  }
  const { rows: brand } = await pool.query(
    `SELECT id FROM brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1`,
    [tenantId],
  );
  let brandId = brand[0]?.id;
  if (!brandId) {
    const { rows: b } = await pool.query(
      `INSERT INTO brands (tenant_id, brand_name) SELECT id, COALESCE(NULLIF(company_name, ''), 'Main brand') FROM tenants WHERE id = $1 RETURNING id`,
      [tenantId],
    );
    brandId = b[0]?.id;
  }
  const { rows } = await pool.query(
    `INSERT INTO visitors (tenant_id, brand_id, session_token, display_name, email, phone, source)
     VALUES ($1,$2,gen_random_uuid()::text,$3,NULLIF($4,''),NULLIF($5,''),$6) RETURNING id`,
    [tenantId, brandId, name || email || phone, email, phone, source],
  );
  events.emit(tenantId, 'contact.created', {
    visitor_id: rows[0].id,
    source,
  });
  return rows[0].id;
}

async function setTags(tenantId, visitorId, tags) {
  await ensureSchema();
  const c = await contactRow(tenantId, visitorId);
  if (!c) throw httpError(404, 'Contact not found');
  const next = cleanTags(tags);
  await pool.query(`UPDATE visitors SET tags = $2 WHERE id = $1`, [
    visitorId,
    next,
  ]);
  for (const t of next.filter((x) => !c.tags.includes(x)))
    events.emit(tenantId, 'contact.tag_added', {
      visitor_id: visitorId,
      tag: t,
    });
  for (const t of c.tags.filter((x) => !next.includes(x)))
    events.emit(tenantId, 'contact.tag_removed', {
      visitor_id: visitorId,
      tag: t,
    });
  return { ...c, tags: next };
}

async function allTags(tenantId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT t AS tag, count(*)::int AS contacts FROM visitors, unnest(tags) t WHERE tenant_id = $1 GROUP BY t ORDER BY count(*) DESC, t LIMIT 500`,
    [tenantId],
  );
  return rows;
}

async function contactCrm(tenantId, visitorId) {
  const c = await contactRow(tenantId, visitorId);
  if (!c) throw httpError(404, 'Contact not found');
  const [{ rows: opps }, { rows: tasks }, calls] = await Promise.all([
    pool.query(
      `SELECT o.id, o.name, o.value_minor, o.status, s.name AS stage_name, p.name AS pipeline_name, p.currency
         FROM crm_opportunities o JOIN crm_stages s ON s.id = o.stage_id JOIN crm_pipelines p ON p.id = o.pipeline_id
        WHERE o.tenant_id = $1 AND o.visitor_id = $2 ORDER BY o.created_at DESC`,
      [tenantId, visitorId],
    ),
    pool.query(
      `SELECT * FROM crm_tasks WHERE tenant_id = $1 AND visitor_id = $2 ORDER BY done_at NULLS FIRST, due_at NULLS LAST`,
      [tenantId, visitorId],
    ),
    require('../voice/crm').callsForContact(tenantId, visitorId),
  ]);
  return { contact: c, opportunities: opps.map(fixMoney), tasks, calls };
}

// ── Opportunities ────────────────────────────────────────────────────────────
const fixMoney = (r) =>
  r && r.value_minor != null ? { ...r, value_minor: Number(r.value_minor) } : r;

const OPP_SELECT = `SELECT o.*, COALESCE(v.display_name, v.email, v.phone) AS contact_name, v.email AS contact_email, v.phone AS contact_phone,
    a.name AS owner_name, p.currency,
    (SELECT min(t.due_at) FROM crm_tasks t WHERE t.opportunity_id = o.id AND t.done_at IS NULL) AS next_task_due,
    (SELECT count(*)::int FROM crm_tasks t WHERE t.opportunity_id = o.id AND t.done_at IS NULL) AS open_tasks
  FROM crm_opportunities o JOIN crm_pipelines p ON p.id = o.pipeline_id
  LEFT JOIN visitors v ON v.id = o.visitor_id LEFT JOIN agents a ON a.id = o.owner_id`;

async function listOpportunities(
  tenantId,
  { pipeline_id, status = 'open', owner_id, q } = {},
) {
  await ensureSchema();
  const params = [tenantId];
  const where = ['o.tenant_id = $1'];
  if (isId(pipeline_id)) {
    params.push(pipeline_id);
    where.push(`o.pipeline_id = $${params.length}`);
  }
  if (['open', 'won', 'lost'].includes(status)) {
    params.push(status);
    where.push(`o.status = $${params.length}`);
  }
  if (isId(owner_id)) {
    params.push(owner_id);
    where.push(`o.owner_id = $${params.length}`);
  }
  const term = text(q, 100);
  if (term) {
    params.push(`%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    where.push(
      `(o.name ILIKE $${params.length} OR v.display_name ILIKE $${params.length} OR v.email ILIKE $${params.length})`,
    );
  }
  const { rows } = await pool.query(
    `${OPP_SELECT} WHERE ${where.join(' AND ')} ORDER BY o.position, o.created_at DESC LIMIT 1000`,
    params,
  );
  return rows.map(fixMoney);
}

async function oppRow(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `${OPP_SELECT} WHERE o.tenant_id = $1 AND o.id = $2`,
    [tenantId, id],
  );
  return fixMoney(rows[0]) || null;
}

async function stageIn(pipelineId, stageId) {
  if (!isId(stageId)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM crm_stages WHERE pipeline_id = $1 AND id = $2`,
    [pipelineId, stageId],
  );
  return rows[0] || null;
}

async function validOwner(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT id FROM agents WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0]?.id || null;
}

async function activity(tenantId, oppId, agentId, kind, body = '') {
  await pool.query(
    `INSERT INTO crm_activities (tenant_id, opportunity_id, agent_id, kind, body) VALUES ($1,$2,$3,$4,$5)`,
    [tenantId, oppId, agentId || null, kind, String(body).slice(0, 4000)],
  );
}

const cleanDate = (v) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(v))
    ? String(v)
    : null;

async function createOpportunity(tenantId, agentId, b) {
  await ensureSchema();
  const p = isId(b.pipeline_id)
    ? await pipelineRow(tenantId, b.pipeline_id)
    : (await pipelines(tenantId))[0];
  if (!p) throw httpError(400, 'Choose a pipeline');
  const stage =
    (await stageIn(p.id, b.stage_id)) ||
    (
      await pool.query(
        `SELECT * FROM crm_stages WHERE pipeline_id = $1 ORDER BY position LIMIT 1`,
        [p.id],
      )
    ).rows[0];
  let visitorId = null;
  if (isId(b.visitor_id)) {
    if (!(await contactRow(tenantId, b.visitor_id)))
      throw httpError(400, 'Contact not found');
    visitorId = b.visitor_id;
  } else if (b.contact)
    visitorId = await findOrCreateContact(tenantId, b.contact);
  const contact = visitorId ? await contactRow(tenantId, visitorId) : null;
  const name = text(b.name, 160) || (contact ? `${contact.name} deal` : '');
  if (!name) throw httpError(400, 'Name the deal or choose a contact');
  const { rows } = await pool.query(
    `INSERT INTO crm_opportunities (tenant_id, pipeline_id, stage_id, visitor_id, name, value_minor, owner_id, source, expected_close, notes, created_by, position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,(SELECT COALESCE(MIN(position),0)-1 FROM crm_opportunities WHERE stage_id = $3)) RETURNING id`,
    [
      tenantId,
      p.id,
      stage.id,
      visitorId,
      name,
      toMinor(b.value),
      (await validOwner(tenantId, b.owner_id)) || agentId || null,
      text(b.source, 60),
      cleanDate(b.expected_close),
      text(b.notes, 4000),
      agentId || null,
    ],
  );
  await activity(
    tenantId,
    rows[0].id,
    agentId,
    'created',
    `Created in ${stage.name}`,
  );
  events.emit(tenantId, 'opportunity.created', {
    opportunity_id: rows[0].id,
    pipeline_id: p.id,
    stage_id: stage.id,
    visitor_id: visitorId,
  });
  return oppRow(tenantId, rows[0].id);
}

async function updateOpportunity(tenantId, agentId, id, b) {
  const o = await oppRow(tenantId, id);
  if (!o) throw httpError(404, 'Deal not found');
  const sets = [];
  const params = [id];
  const set = (col, v) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  const log = [];
  if (b.name !== undefined) {
    const n = text(b.name, 160);
    if (!n) throw httpError(400, 'Name the deal');
    set('name', n);
  }
  if (b.value !== undefined) {
    const v = toMinor(b.value);
    if (v !== o.value_minor)
      log.push([
        'value',
        `Value changed to ${(v / 100).toFixed(2)} ${o.currency}`,
      ]);
    set('value_minor', v);
  }
  if (b.owner_id !== undefined)
    set('owner_id', (await validOwner(tenantId, b.owner_id)) || null);
  if (b.expected_close !== undefined)
    set('expected_close', cleanDate(b.expected_close));
  if (b.notes !== undefined) set('notes', text(b.notes, 4000));
  if (b.source !== undefined) set('source', text(b.source, 60));
  if (b.position !== undefined && Number.isFinite(Number(b.position)))
    set('position', Number(b.position));
  if (b.visitor_id !== undefined) {
    if (b.visitor_id && !(await contactRow(tenantId, b.visitor_id)))
      throw httpError(400, 'Contact not found');
    set('visitor_id', b.visitor_id || null);
  }
  let stageChange = null;
  if (b.stage_id !== undefined && b.stage_id !== o.stage_id) {
    const s = await stageIn(o.pipeline_id, b.stage_id);
    if (!s) throw httpError(400, 'That stage isn’t in this pipeline');
    const { rows: from } = await pool.query(
      `SELECT name FROM crm_stages WHERE id = $1`,
      [o.stage_id],
    );
    set('stage_id', s.id);
    stageChange = { from: o.stage_id, to: s.id };
    log.push(['stage', `Moved from ${from[0]?.name || '?'} to ${s.name}`]);
  }
  let statusChange = null;
  if (b.status !== undefined && b.status !== o.status) {
    if (!['open', 'won', 'lost'].includes(b.status))
      throw httpError(400, 'Status must be open, won or lost');
    set('status', b.status);
    set('closed_at', b.status === 'open' ? null : new Date());
    set(
      'lost_reason',
      b.status === 'lost' ? text(b.lost_reason, 200) || null : null,
    );
    statusChange = b.status;
    log.push([
      'status',
      b.status === 'open'
        ? 'Reopened'
        : b.status === 'won'
          ? 'Marked won 🎉'
          : `Marked lost${b.lost_reason ? `: ${text(b.lost_reason, 200)}` : ''}`,
    ]);
  }
  if (!sets.length) return o;
  sets.push('updated_at = NOW()');
  await pool.query(
    `UPDATE crm_opportunities SET ${sets.join(', ')} WHERE id = $1`,
    params,
  );
  for (const [kind, body] of log)
    await activity(tenantId, id, agentId, kind, body);
  if (stageChange)
    events.emit(tenantId, 'opportunity.stage_changed', {
      opportunity_id: id,
      pipeline_id: o.pipeline_id,
      visitor_id: o.visitor_id,
      from_stage_id: stageChange.from,
      stage_id: stageChange.to,
    });
  if (statusChange)
    events.emit(
      tenantId,
      `opportunity.${statusChange === 'open' ? 'reopened' : statusChange}`,
      {
        opportunity_id: id,
        pipeline_id: o.pipeline_id,
        visitor_id: o.visitor_id,
      },
    );
  return oppRow(tenantId, id);
}

async function deleteOpportunity(tenantId, id) {
  if (!isId(id)) throw httpError(404, 'Deal not found');
  const { rowCount } = await pool.query(
    `DELETE FROM crm_opportunities WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'Deal not found');
}

async function opportunityDetail(tenantId, id) {
  const o = await oppRow(tenantId, id);
  if (!o) throw httpError(404, 'Deal not found');
  const [{ rows: acts }, { rows: tasks }] = await Promise.all([
    pool.query(
      `SELECT a.*, ag.name AS agent_name FROM crm_activities a LEFT JOIN agents ag ON ag.id = a.agent_id WHERE a.opportunity_id = $1 ORDER BY a.created_at DESC LIMIT 200`,
      [id],
    ),
    pool.query(
      `SELECT t.*, ag.name AS assignee_name FROM crm_tasks t LEFT JOIN agents ag ON ag.id = t.assigned_to WHERE t.opportunity_id = $1 ORDER BY t.done_at NULLS FIRST, t.due_at NULLS LAST`,
      [id],
    ),
  ]);
  const contact = o.visitor_id
    ? await contactRow(tenantId, o.visitor_id)
    : null;
  return { ...o, contact, activities: acts, tasks };
}

async function addNote(tenantId, agentId, id, body) {
  const o = await oppRow(tenantId, id);
  if (!o) throw httpError(404, 'Deal not found');
  const b = text(body, 4000);
  if (!b) throw httpError(400, 'Write a note');
  await activity(tenantId, id, agentId, 'note', b);
  return opportunityDetail(tenantId, id);
}

// ── Tasks ────────────────────────────────────────────────────────────────────
function cleanDue(v) {
  if (v === null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

async function listTasks(
  tenantId,
  agentId,
  { scope = 'mine', status = 'open' } = {},
) {
  await ensureSchema();
  const params = [tenantId];
  const where = ['t.tenant_id = $1'];
  if (scope === 'mine') {
    params.push(agentId);
    where.push(`t.assigned_to = $${params.length}`);
  }
  if (status === 'open') where.push('t.done_at IS NULL');
  else if (status === 'done') where.push('t.done_at IS NOT NULL');
  const { rows } = await pool.query(
    `SELECT t.*, ag.name AS assignee_name, o.name AS opportunity_name, COALESCE(v.display_name, v.email, v.phone) AS contact_name
       FROM crm_tasks t LEFT JOIN agents ag ON ag.id = t.assigned_to LEFT JOIN crm_opportunities o ON o.id = t.opportunity_id
       LEFT JOIN visitors v ON v.id = COALESCE(t.visitor_id, o.visitor_id)
      WHERE ${where.join(' AND ')} ORDER BY t.done_at DESC NULLS FIRST, t.due_at NULLS LAST, t.created_at LIMIT 500`,
    params,
  );
  return rows;
}

async function createTask(tenantId, agentId, b) {
  await ensureSchema();
  const title = text(b.title, 200);
  if (!title) throw httpError(400, 'Describe the task');
  let oppId = null;
  let visitorId = null;
  if (b.opportunity_id) {
    const o = await oppRow(tenantId, b.opportunity_id);
    if (!o) throw httpError(400, 'Deal not found');
    oppId = o.id;
    visitorId = o.visitor_id;
  } else if (b.visitor_id) {
    if (!(await contactRow(tenantId, b.visitor_id)))
      throw httpError(400, 'Contact not found');
    visitorId = b.visitor_id;
  }
  const due = cleanDue(b.due_at);
  if (due === undefined) throw httpError(400, 'The due date isn’t valid');
  const { rows } = await pool.query(
    `INSERT INTO crm_tasks (tenant_id, opportunity_id, visitor_id, title, due_at, assigned_to, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [
      tenantId,
      oppId,
      visitorId,
      title,
      due,
      (await validOwner(tenantId, b.assigned_to)) || agentId || null,
      agentId || null,
    ],
  );
  if (oppId)
    await activity(tenantId, oppId, agentId, 'task', `Task added: ${title}`);
  events.emit(tenantId, 'task.created', {
    task_id: rows[0].id,
    opportunity_id: oppId,
    visitor_id: visitorId,
  });
  return rows[0];
}

async function updateTask(tenantId, agentId, id, b) {
  if (!isId(id)) throw httpError(404, 'Task not found');
  const { rows } = await pool.query(
    `SELECT * FROM crm_tasks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  const t = rows[0];
  if (!t) throw httpError(404, 'Task not found');
  const title = b.title !== undefined ? text(b.title, 200) : t.title;
  if (!title) throw httpError(400, 'Describe the task');
  const due = b.due_at !== undefined ? cleanDue(b.due_at) : t.due_at;
  if (due === undefined) throw httpError(400, 'The due date isn’t valid');
  const assigned =
    b.assigned_to !== undefined
      ? await validOwner(tenantId, b.assigned_to)
      : t.assigned_to;
  const done =
    b.done !== undefined
      ? b.done
        ? t.done_at || new Date()
        : null
      : t.done_at;
  const { rows: out } = await pool.query(
    `UPDATE crm_tasks SET title = $2, due_at = $3, assigned_to = $4, done_at = $5 WHERE id = $1 RETURNING *`,
    [id, title, due, assigned, done],
  );
  if (b.done && !t.done_at) {
    if (t.opportunity_id)
      await activity(
        tenantId,
        t.opportunity_id,
        agentId,
        'task_done',
        `Task done: ${title}`,
      );
    events.emit(tenantId, 'task.completed', {
      task_id: id,
      opportunity_id: t.opportunity_id,
      visitor_id: t.visitor_id,
    });
  }
  return out[0];
}

async function deleteTask(tenantId, id) {
  if (!isId(id)) throw httpError(404, 'Task not found');
  const { rowCount } = await pool.query(
    `DELETE FROM crm_tasks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'Task not found');
}

// ── Summary ──────────────────────────────────────────────────────────────────
async function summary(tenantId, agentId, pipelineId) {
  await ensureSchema();
  const p = isId(pipelineId)
    ? await pipelineRow(tenantId, pipelineId)
    : (await pipelines(tenantId))[0];
  if (!p) throw httpError(404, 'Pipeline not found');
  const { rows } = await pool.query(
    `SELECT
       COALESCE(SUM(o.value_minor) FILTER (WHERE o.status = 'open'), 0)::bigint AS open_value,
       COALESCE(SUM(o.value_minor * s.probability / 100.0) FILTER (WHERE o.status = 'open'), 0)::bigint AS weighted_value,
       count(*) FILTER (WHERE o.status = 'open')::int AS open_count,
       COALESCE(SUM(o.value_minor) FILTER (WHERE o.status = 'won' AND o.closed_at >= date_trunc('month', NOW())), 0)::bigint AS won_this_month,
       count(*) FILTER (WHERE o.status = 'won' AND o.closed_at >= date_trunc('month', NOW()))::int AS won_count,
       count(*) FILTER (WHERE o.status = 'lost' AND o.closed_at >= date_trunc('month', NOW()))::int AS lost_count
     FROM crm_opportunities o JOIN crm_stages s ON s.id = o.stage_id WHERE o.tenant_id = $1 AND o.pipeline_id = $2`,
    [tenantId, p.id],
  );
  const { rows: t } = await pool.query(
    `SELECT count(*) FILTER (WHERE due_at < NOW())::int AS overdue, count(*) FILTER (WHERE due_at::date = NOW()::date)::int AS due_today
       FROM crm_tasks WHERE tenant_id = $1 AND assigned_to = $2 AND done_at IS NULL`,
    [tenantId, agentId],
  );
  const r = rows[0];
  const closed = r.won_count + r.lost_count;
  return {
    currency: p.currency,
    open_value: Number(r.open_value),
    weighted_value: Number(r.weighted_value),
    open_count: r.open_count,
    won_this_month: Number(r.won_this_month),
    won_count: r.won_count,
    win_rate: closed ? Math.round((r.won_count / closed) * 100) : null,
    tasks_overdue: t[0].overdue,
    tasks_due_today: t[0].due_today,
  };
}

module.exports = {
  pipelinesSchema: ensureSchema,
  ensureSchema,
  httpError,
  isId,
  CURRENCIES,
  toMinor,
  cleanTags,
  cleanStages,
  pipelines,
  createPipeline,
  updatePipeline,
  deletePipeline,
  searchContacts,
  findOrCreateContact,
  setTags,
  allTags,
  contactCrm,
  listOpportunities,
  createOpportunity,
  updateOpportunity,
  deleteOpportunity,
  opportunityDetail,
  addNote,
  listTasks,
  createTask,
  updateTask,
  deleteTask,
  summary,
};
