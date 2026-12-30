'use strict';

/**
 * workflows/engine.js — runs a workflow run's steps until it finishes or waits.
 * Every step is logged. A failed action is logged and the run carries on, so
 * one bad email address doesn't stop a follow-up sequence.
 */

const { pool } = require('../lib/db');
const logger = require('../utils/logger');
const { STEPS } = require('./catalog');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));

// ── Merge tags ───────────────────────────────────────────────────────────────
function moneyText(minor, currency) {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: minor % 100 ? 2 : 0,
    }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency || ''}`.trim();
  }
}

/** Fills {{contact.first_name}} etc. Unknown tags become empty. */
function render(template, vars, escape = (s) => s) {
  return String(template || '').replace(
    /\{\{\s*([a-z_]+)\.([a-z_]+)\s*\}\}/gi,
    (_m, a, b) =>
      escape(String(vars?.[a.toLowerCase()]?.[b.toLowerCase()] ?? '')),
  );
}

const escapeHtml = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );

/** Plain text with blank-line paragraphs → simple, escaped HTML email. */
function emailHtml(body, vars) {
  const filled = render(body, vars, escapeHtml);
  return filled
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

async function loadVars(run) {
  const vars = { contact: {}, deal: {}, workspace: {} };
  const { rows: t } = await pool.query(
    `SELECT company_name FROM tenants WHERE id = $1`,
    [run.tenant_id],
  );
  vars.workspace.name = t[0]?.company_name || '';
  if (run.visitor_id) {
    const { rows } = await pool
      .query(
        `SELECT display_name, email, phone, tags, sms_unsubscribed_at, email_unsubscribed_at FROM visitors WHERE id = $1`,
        [run.visitor_id],
      )
      .catch(async () =>
        pool.query(
          `SELECT display_name, email, NULL AS phone, '{}'::text[] AS tags FROM visitors WHERE id = $1`,
          [run.visitor_id],
        ),
      );
    const v = rows[0];
    if (v) {
      const name =
        v.display_name && v.display_name !== v.phone ? v.display_name : '';
      vars.contact = {
        name: name || v.email || v.phone || '',
        first_name: (name || '').split(/\s+/)[0] || 'there',
        email: v.email || '',
        phone: v.phone || '',
        tags: v.tags || [],
        sms_unsubscribed: Boolean(v.sms_unsubscribed_at),
        email_unsubscribed: Boolean(v.email_unsubscribed_at),
      };
    }
  }
  if (run.opportunity_id) {
    const { rows } = await pool
      .query(
        `SELECT o.name, o.value_minor, o.status, o.owner_id, o.pipeline_id, s.name AS stage, p.currency
         FROM crm_opportunities o JOIN crm_stages s ON s.id = o.stage_id JOIN crm_pipelines p ON p.id = o.pipeline_id WHERE o.id = $1`,
        [run.opportunity_id],
      )
      .catch(() => ({ rows: [] }));
    const o = rows[0];
    if (o)
      vars.deal = {
        name: o.name,
        value: moneyText(Number(o.value_minor), o.currency),
        value_minor: Number(o.value_minor),
        stage: o.stage,
        status: o.status,
        owner_id: o.owner_id,
        pipeline_id: o.pipeline_id,
      };
  }
  return vars;
}

// ── Actions ──────────────────────────────────────────────────────────────────
const crm = () => require('../crm/service');
const skip = (detail) => ({ result: 'skipped', detail });
const ok = (detail = '') => ({ result: 'ok', detail });

async function sendMail(tenantId, to, subject, html) {
  const email = require('../services/email.service');
  const smtp = await email.getTenantSmtpConfig(tenantId).catch(() => null);
  if (!smtp) return skip('Your workspace email (Email / SMTP) isn’t set up');
  await email
    .buildTransporter(smtp)
    .sendMail({ from: email.fromAddress(smtp), to, subject, html });
  return ok(`Sent to ${to}`);
}

async function agentEmail(tenantId, who, vars) {
  const id = who === 'owner' ? vars.deal.owner_id : who;
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT email FROM agents WHERE tenant_id = $1 AND id = $2 AND is_active`,
    [tenantId, id],
  );
  return rows[0]?.email || null;
}

/** The run's deal, or the contact's latest open deal (in a pipeline if given). */
async function dealFor(run, pipelineId) {
  if (run.opportunity_id) {
    const { rows } = await pool.query(
      `SELECT id, pipeline_id FROM crm_opportunities WHERE id = $1`,
      [run.opportunity_id],
    );
    if (rows[0] && (!pipelineId || rows[0].pipeline_id === pipelineId))
      return rows[0].id;
  }
  if (!run.visitor_id) return null;
  const { rows } = await pool.query(
    `SELECT id FROM crm_opportunities WHERE tenant_id = $1 AND visitor_id = $2 AND status = 'open' AND ($3::uuid IS NULL OR pipeline_id = $3) ORDER BY updated_at DESC LIMIT 1`,
    [run.tenant_id, run.visitor_id, pipelineId || null],
  );
  return rows[0]?.id || null;
}

const ACTIONS = {
  async send_email(run, c, vars) {
    if (!vars.contact.email) return skip('The contact has no email address');
    if (vars.contact.email_unsubscribed)
      return skip('The contact unsubscribed from email');
    return sendMail(
      run.tenant_id,
      vars.contact.email,
      render(c.subject, vars),
      emailHtml(c.body, vars),
    );
  },
  async send_sms(run, c, vars) {
    if (!vars.contact.phone) return skip('The contact has no phone number');
    if (vars.contact.sms_unsubscribed) return skip('The contact replied STOP');
    const campaigns = require('../campaigns/service');
    const provider = await campaigns.resolveProvider(run.tenant_id, null);
    if (!provider)
      return skip('No SMS number is set up (Campaigns → SMS providers)');
    await campaigns.sendSms(
      provider,
      vars.contact.phone,
      render(c.text, vars).slice(0, 1600),
    );
    return ok(`Sent to ${vars.contact.phone}`);
  },
  /** Speed-to-lead: the AI calls the contact, inside the call center's rules. */
  async ai_call(run, c, vars) {
    if (!vars.contact.phone) return skip('The contact has no phone number');
    // Don't ring back someone the AI just spoke to because of that very call.
    if (
      run.context?.event === 'contact.created' &&
      run.context?.source === 'phone'
    )
      return skip('This contact came from a phone call');
    const { getVoiceContext } = require('../voice/context');
    const r = await getVoiceContext().automation.callContact(run.tenant_id, {
      phone: vars.contact.phone,
      name: vars.contact.first_name === 'there' ? '' : vars.contact.name,
      interest: render(c.interest || '', vars) || 'your request',
      contactId: run.visitor_id,
    });
    return r.ok ? ok(r.detail) : skip(r.detail);
  },
  async notify_staff(run, c, vars) {
    const to = await agentEmail(run.tenant_id, c.to, vars);
    if (!to)
      return skip(
        c.to === 'owner' ? 'The deal has no owner' : 'Team member not found',
      );
    return sendMail(
      run.tenant_id,
      to,
      render(c.subject, vars),
      emailHtml(c.body, vars),
    );
  },
  async add_tag(run, c, vars) {
    if (!run.visitor_id) return skip('No contact');
    if (vars.contact.tags?.includes(c.tag))
      return ok(`Already tagged “${c.tag}”`);
    const out = await crm().setTags(run.tenant_id, run.visitor_id, [
      ...(vars.contact.tags || []),
      c.tag,
    ]);
    vars.contact.tags = out.tags;
    return ok(`Tagged “${c.tag}”`);
  },
  async remove_tag(run, c, vars) {
    if (!run.visitor_id) return skip('No contact');
    const out = await crm().setTags(
      run.tenant_id,
      run.visitor_id,
      (vars.contact.tags || []).filter((t) => t !== c.tag),
    );
    vars.contact.tags = out.tags;
    return ok(`Removed “${c.tag}”`);
  },
  async create_opportunity(run, c, vars) {
    const o = await crm().createOpportunity(run.tenant_id, null, {
      pipeline_id: c.pipeline_id,
      stage_id: c.stage_id,
      visitor_id: run.visitor_id || undefined,
      name: render(c.name, vars) || undefined,
      value: c.value,
      source: 'Workflow',
    });
    await pool.query(
      `UPDATE workflow_runs SET opportunity_id = $2 WHERE id = $1`,
      [run.id, o.id],
    );
    run.opportunity_id = o.id;
    Object.assign(vars, await loadVars(run));
    return ok(`Created “${o.name}”`);
  },
  async move_opportunity(run, c, vars) {
    const id = await dealFor(run, c.pipeline_id);
    if (!id) return skip('No open deal in that pipeline');
    await crm().updateOpportunity(run.tenant_id, null, id, {
      stage_id: c.stage_id,
    });
    if (!run.opportunity_id) run.opportunity_id = id;
    Object.assign(vars, await loadVars(run));
    return ok(`Moved to ${vars.deal.stage}`);
  },
  async set_opportunity_status(run, c) {
    const id = await dealFor(run);
    if (!id) return skip('No deal');
    await crm().updateOpportunity(run.tenant_id, null, id, {
      status: c.status,
      lost_reason: c.status === 'lost' ? 'Set by workflow' : undefined,
    });
    return ok(c.status === 'open' ? 'Reopened' : `Marked ${c.status}`);
  },
  async create_task(run, c, vars) {
    const hours = Number(c.due_in_hours);
    const assigned =
      c.assign_to === 'owner' || !c.assign_to
        ? vars.deal.owner_id
        : c.assign_to;
    const t = await crm().createTask(run.tenant_id, null, {
      title: render(c.title, vars),
      due_at:
        Number.isFinite(hours) && hours > 0
          ? new Date(Date.now() + hours * 3_600_000).toISOString()
          : null,
      opportunity_id: run.opportunity_id || undefined,
      visitor_id: run.opportunity_id ? undefined : run.visitor_id || undefined,
      assigned_to: assigned,
    });
    return ok(`Task “${t.title}”`);
  },
  async webhook(run, c, vars) {
    const url = String(c.url || '');
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      return { result: 'failed', detail: 'The URL isn’t valid' };
    }
    if (
      !/^https:\/\//i.test(url) ||
      !(await require('../rdns/crawler').isSafeHost(host))
    )
      return {
        result: 'failed',
        detail: 'Only public https:// addresses are allowed',
      };
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'OmniCore-Workflows/1.0',
        },
        body: JSON.stringify({
          workflow_id: run.workflow_id,
          run_id: run.id,
          event: run.context?.event,
          contact: {
            id: run.visitor_id,
            ...vars.contact,
            tags: vars.contact.tags,
          },
          deal: run.opportunity_id
            ? { id: run.opportunity_id, ...vars.deal }
            : null,
          data: run.context,
        }),
      });
      return res.ok
        ? ok(`HTTP ${res.status}`)
        : { result: 'failed', detail: `HTTP ${res.status}` };
    } catch (err) {
      return {
        result: 'failed',
        detail: err.name === 'AbortError' ? 'Timed out' : err.message,
      };
    } finally {
      clearTimeout(t);
    }
  },
};

/** "Continue only if…" */
function conditionMet(c, vars) {
  const v = String(c.value ?? '')
    .trim()
    .toLowerCase();
  switch (c.check) {
    case 'has_tag':
      return (vars.contact.tags || []).includes(v);
    case 'not_has_tag':
      return !(vars.contact.tags || []).includes(v);
    case 'has_email':
      return Boolean(vars.contact.email);
    case 'has_phone':
      return Boolean(vars.contact.phone);
    case 'deal_value_at_least':
      return (
        vars.deal.value_minor != null &&
        vars.deal.value_minor >= Math.round(Number(v || 0) * 100)
      );
    case 'deal_open':
      return vars.deal.status === 'open';
    default:
      return false;
  }
}

// ── Runner ───────────────────────────────────────────────────────────────────
async function log(runId, index, type, r) {
  await pool.query(
    `INSERT INTO workflow_run_logs (run_id, step_index, step_type, result, detail) VALUES ($1,$2,$3,$4,$5)`,
    [runId, index, type, r.result, String(r.detail || '').slice(0, 500)],
  );
}

async function finish(runId, status, error = null) {
  await pool.query(
    `UPDATE workflow_runs SET status = $2, error = $3, next_run_at = NULL, finished_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [runId, status, error],
  );
}

async function runSteps(runId) {
  const { rows } = await pool.query(
    `SELECT * FROM workflow_runs WHERE id = $1 AND status = 'running'`,
    [runId],
  );
  const run = rows[0];
  if (!run) return;
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const vars = await loadVars(run);
  let i = run.step_index;
  let done = 0;
  try {
    while (i < steps.length) {
      if (++done > require('./service').MAX_STEPS_PER_RUN)
        return finish(run.id, 'failed', 'Stopped: too many steps');
      // Someone may have cancelled the run while it was waiting.
      const { rows: st } = await pool.query(
        `SELECT status FROM workflow_runs WHERE id = $1`,
        [run.id],
      );
      if (st[0]?.status !== 'running') return;
      const step = steps[i];
      const def = STEPS[step?.type];
      if (!def) {
        await log(
          run.id,
          i,
          String(step?.type || 'unknown'),
          skip('Unknown step'),
        );
      } else if (step.type === 'wait') {
        const ms = require('./service').waitMs(step.config || {});
        await log(
          run.id,
          i,
          'wait',
          ok(
            `Waiting ${step.config.amount} ${Number(step.config.amount) === 1 ? String(step.config.unit).replace(/s$/, '') : step.config.unit}`,
          ),
        );
        await pool.query(
          `UPDATE workflow_runs SET status = 'waiting', step_index = $2, next_run_at = NOW() + ($3 || ' milliseconds')::interval, updated_at = NOW() WHERE id = $1`,
          [run.id, i + 1, String(Math.max(60_000, ms))],
        );
        return;
      } else if (step.type === 'condition') {
        if (!conditionMet(step.config || {}, vars)) {
          await log(run.id, i, 'condition', {
            result: 'stopped',
            detail: 'Condition not met, workflow ended for this contact',
          });
          return finish(run.id, 'stopped');
        }
        await log(run.id, i, 'condition', ok('Condition met'));
      } else {
        let r;
        try {
          r = await ACTIONS[step.type](run, step.config || {}, vars);
        } catch (err) {
          r = { result: 'failed', detail: err.message };
        }
        await log(run.id, i, step.type, r);
      }
      i += 1;
      await pool.query(
        `UPDATE workflow_runs SET step_index = $2, updated_at = NOW() WHERE id = $1`,
        [run.id, i],
      );
    }
    return finish(run.id, 'completed');
  } catch (err) {
    logger.error({ err, runId }, 'workflow_engine_error');
    return finish(run.id, 'failed', err.message.slice(0, 300));
  }
}

module.exports = {
  render,
  emailHtml,
  conditionMet,
  process: runSteps,
  runSteps,
  ACTIONS,
};
