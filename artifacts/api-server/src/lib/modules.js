'use strict';

/**
 * modules.js
 * Which products a workspace may use. A single-product plan lists its products
 * in `billing_plans.modules`, copied to `tenants.modules` when the plan starts.
 * NULL means every product, as on the all-in-one plans.
 *
 * AI replies, HR, payments and online stores also keep their own on/off switch.
 */

const jwt = require('jsonwebtoken');
const { pool } = require('./db');
const logger = require('../utils/logger');

const MODULES = [
  'inbox',
  'crm', // CRM, workflows, campaigns, sites, calendars and ads
  'pos',
  'communities',
  'payments',
  'voice',
  'hr',
  'stores',
];

// First matching path wins. A route that several products use lists them all;
// a route that is not here is open to every workspace.
const ROUTES = [
  // Team chat, which every workspace has, uploads its files here.
  [/^\/conversations\/upload$/, null],
  [/^\/(conversations|canned-responses)(\/|$)/, ['inbox']],
  [/^\/channels(\/|$)/, ['inbox', 'crm']],
  [/^\/meta\/ads(\/|$)/, ['crm']],
  [/^\/meta(\/|$)/, ['inbox', 'crm']],
  // Text message accounts are set up once and used by both.
  [/^\/campaigns\/sms-providers(\/|$)/, ['inbox', 'crm']],
  [/^\/(campaigns|crm|workflows|sites|calendars)(\/|$)/, ['crm']],
  [/^\/pos(\/|$)/, ['pos']],
  [/^\/communities(\/|$)/, ['communities']],
  [/^\/payments(\/|$)/, ['payments']],
  [/^\/voice(\/|$)/, ['voice']],
  [/^\/stores(\/|$)/, ['stores']],
  [/^\/v1\/(conversations|tickets)(\/|$)/, ['inbox']],
  [/^\/v1\/contacts\/[^/]+\/conversations$/, ['inbox']],
];

/** Products that open a path, or null when every workspace may use it. */
function modulesForPath(path) {
  // Express ignores case and a trailing slash, so this must too.
  const p = path.toLowerCase().replace(/(.)\/+$/, '$1');
  const hit = ROUTES.find(([re]) => re.test(p));
  return hit ? hit[1] : null;
}

/** Cleans a list from a form. An empty list means every product. */
function normalizeModules(input) {
  if (!Array.isArray(input)) return null;
  const list = MODULES.filter((m) => input.includes(m));
  return list.length ? list : null;
}

function allows(modules, needed) {
  return !needed || !modules || needed.some((m) => modules.includes(m));
}

let _ready = null;
function ensureTenantColumn() {
  _ready ??= pool
    .query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS modules TEXT[]`)
    .catch((err) => {
      _ready = null; // allow retry on next call
      throw err;
    });
  return _ready;
}

async function getTenantModules(tenantId) {
  await ensureTenantColumn();
  const { rows } = await pool.query(
    'SELECT modules FROM tenants WHERE id = $1',
    [tenantId],
  );
  return rows[0]?.modules || null;
}

async function setTenantModules(tenantId, modules) {
  await ensureTenantColumn();
  await pool.query('UPDATE tenants SET modules = $2 WHERE id = $1', [
    tenantId,
    modules || null,
  ]);
}

function refuse(res) {
  return res.status(403).json({
    error:
      'Your plan does not include this product. You can add it in Billing.',
    code: 'MODULE_NOT_IN_PLAN',
  });
}

/**
 * Refuses signed-in requests to products outside the workspace's plan. Requests
 * without a valid staff token go on: public pages have none, and the router
 * behind this one refuses the rest.
 */
async function moduleGate(req, res, next) {
  const needed = modulesForPath(req.path);
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!needed || !token || !process.env.JWT_SECRET) return next();
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return next();
  }
  if (!payload.tenantId) return next();
  try {
    // Staff of an agency or the platform may be working in another workspace.
    const { applyWorkspaceOverride } = require('../middleware/auth');
    const probe = {
      headers: req.headers,
      agent: {
        id: payload.sub,
        tenantId: payload.tenantId,
        email: payload.email,
      },
    };
    await applyWorkspaceOverride(probe, res, () => {});
    const modules = await getTenantModules(probe.agent.tenantId);
    return allows(modules, needed) ? next() : refuse(res);
  } catch (err) {
    logger.error({ err: err.message }, 'module_gate_failed');
    return next(err);
  }
}

module.exports = {
  MODULES,
  modulesForPath,
  normalizeModules,
  allows,
  getTenantModules,
  setTenantModules,
  moduleGate,
  refuse,
};
