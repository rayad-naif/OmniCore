'use strict';

/**
 * agencyPlan.js
 * Turns a workspace into an agency while it is on a plan that includes client
 * workspaces, and suspends that agency when the plan ends. Client workspaces are
 * never changed here. Agencies the super admin made by hand are left alone.
 */

const crypto = require('crypto');
const { pool } = require('./db');
const logger = require('../utils/logger');
const { ensureAgencySchema, clearHostCache } = require('./agencies');

let columnReady = null;
function ensureColumn() {
  if (!columnReady) {
    columnReady = ensureAgencySchema()
      .then(() =>
        pool.query(
          `ALTER TABLE agencies ADD COLUMN IF NOT EXISTS from_plan BOOLEAN NOT NULL DEFAULT FALSE`,
        ),
      )
      .catch((err) => {
        columnReady = null; // allow retry on next call
        throw err;
      });
  }
  return columnReady;
}

async function syncAgencyWithPlan(tenantId, maxWorkspaces) {
  await ensureColumn();

  if (!(maxWorkspaces > 0)) {
    const { rowCount } = await pool.query(
      `UPDATE agencies SET status = 'suspended', updated_at = NOW()
        WHERE home_tenant_id = $1 AND from_plan AND status <> 'suspended'`,
      [tenantId],
    );
    if (rowCount) {
      clearHostCache();
      logger.info({ tenantId }, 'agency_suspended_plan_ended');
    }
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // A client workspace of another agency cannot become an agency itself.
    const { rows } = await client.query(
      `SELECT t.company_name, t.agency_id,
              (SELECT a.id FROM agents a
                WHERE a.tenant_id = t.id AND a.role = 'admin' AND a.is_active
                ORDER BY a.created_at LIMIT 1) AS owner_id
         FROM tenants t WHERE t.id = $1 FOR UPDATE OF t`,
      [tenantId],
    );
    const tenant = rows[0];
    if (!tenant || tenant.agency_id || !tenant.owner_id) {
      await client.query('ROLLBACK');
      logger.error({ tenantId }, 'agency_plan_without_agency');
      return;
    }
    const name = String(tenant.company_name || 'Agency').slice(0, 120);
    const slug = `${
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'agency'
    }-${crypto.randomBytes(3).toString('hex')}`;
    const { rows: agency } = await client.query(
      `INSERT INTO agencies (name, slug, home_tenant_id, max_workspaces, branding, from_plan)
       VALUES ($1, $2, $3, $4, jsonb_build_object('appName', $1::text), TRUE)
       ON CONFLICT (home_tenant_id) DO UPDATE
         SET status = 'active', max_workspaces = EXCLUDED.max_workspaces, updated_at = NOW()
         WHERE agencies.from_plan
       RETURNING id`,
      [name, slug, tenantId, maxWorkspaces],
    );
    if (agency[0]) {
      await client.query(
        `INSERT INTO agency_members (agency_id, agent_id, role)
         SELECT $1, $2, 'owner'
          WHERE NOT EXISTS (SELECT 1 FROM agency_members WHERE agency_id = $1)
         ON CONFLICT DO NOTHING`,
        [agency[0].id, tenant.owner_id],
      );
    }
    await client.query('COMMIT');
    logger.info({ tenantId, maxWorkspaces }, 'agency_active_from_plan');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  clearHostCache();
}

module.exports = { syncAgencyWithPlan };
