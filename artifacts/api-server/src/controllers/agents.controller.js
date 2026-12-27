'use strict';

/**
 * agents.controller.js
 * GET    /api/agents           — list agents for tenant (admin only)
 * POST   /api/agents           — invite (create) agent  (admin only)
 * DELETE /api/agents/:id       — remove agent            (admin only)
 * PATCH  /api/agents/me        — update own profile      (any auth'd agent)
 *
 * Super-admin account is always excluded from listing and cannot be deleted
 * by any admin or agent.
 */

const { Router } = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool } = require('../lib/db');
const {
  requireAuth,
  requireRole,
  isSuperAdminAgent,
} = require('../middleware/auth');
const { isReservedEmail } = require('../lib/accounts');
const { seatLimitError } = require('../lib/planLimits');
const logger = require('../utils/logger');
const { sendAgentInviteEmail } = require('../services/email.service');
const {
  normalizePermissions,
  defaultPermissionsForRole,
} = require('../lib/permissions');

const router = Router();
router.use(requireAuth);

// Self-healing migration: per-feature RBAC permission map.
pool
  .query(
    `ALTER TABLE agents ADD COLUMN IF NOT EXISTS permissions_json JSONB NOT NULL DEFAULT '{}'`,
  )
  .catch((err) =>
    logger.warn({ err: err.message }, 'agents_permissions_migration_warning'),
  );

const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || '')
  .trim()
  .toLowerCase();

const VALID_ROLES = new Set(['admin', 'agent', 'supervisor']);

// ─── GET /api/agents ──────────────────────────────────────────────────────────
router.get('/', requireRole('admin'), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, email, role, is_active, permissions_json, created_at
       FROM agents
       WHERE tenant_id = $1
         AND ($2 = '' OR lower(email) != $2)
       ORDER BY created_at ASC`,
      [req.agent.tenantId, SUPER_ADMIN_EMAIL],
    );
    // Return resolved permissions so the UI always has a complete map.
    const withPerms = rows.map((r) => ({
      ...r,
      permissions: normalizePermissions(r.permissions_json || {}, r.role),
    }));
    return res.json(withPerms);
  } catch (err) {
    next(err);
  }
});

// Runs the INSERT only while the plan has a free seat.
async function createWithinSeatLimit(tenantId, sql, params) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const limitError = await seatLimitError(client, tenantId);
    if (limitError) {
      await client.query('ROLLBACK');
      return { limitError };
    }
    const { rows } = await client.query(sql, params);
    await client.query('COMMIT');
    return { agent: rows[0] };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ─── POST /api/agents ─────────────────────────────────────────────────────────
// Invites (creates) an agent. The agent is created with a random throwaway
// password and emailed a "set your password" link (valid 7 days) via platform
// SMTP. The invite link is only returned in the response in non-production.
router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const { name, email, role = 'agent', permissions } = req.body || {};
    if (!name?.trim() || !email?.trim()) {
      return res.status(400).json({ error: 'name and email are required' });
    }
    if (!VALID_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await pool.query(
      'SELECT id FROM agents WHERE email = $1',
      [normalizedEmail],
    );
    if (existing.rows.length) {
      return res.status(409).json({ error: 'Email already in use' });
    }
    // Super admin rights follow the email, so a workspace admin must not be
    // able to create (and then set the password of) such an account.
    if (
      (await isReservedEmail(normalizedEmail)) &&
      !(await isSuperAdminAgent(req.agent))
    ) {
      return res.status(409).json({ error: 'Email already in use' });
    }

    // Build the permission map: explicit selection if provided, else role defaults.
    const perms = permissions
      ? normalizePermissions(permissions, role)
      : defaultPermissionsForRole(role);

    // Random throwaway password — the agent sets their own via the invite link.
    const randomPassword = crypto.randomBytes(24).toString('hex');
    const password_hash = await bcrypt.hash(randomPassword, 10);
    const { agent, limitError } = await createWithinSeatLimit(
      req.agent.tenantId,
      `INSERT INTO agents (tenant_id, name, email, role, password_hash, is_active, permissions_json)
       VALUES ($1, $2, $3, $4, $5, true, $6)
       RETURNING id, name, email, role, is_active, permissions_json, created_at`,
      [
        req.agent.tenantId,
        name.trim(),
        normalizedEmail,
        role,
        password_hash,
        JSON.stringify(perms),
      ],
    );
    if (limitError) return res.status(403).json({ error: limitError });

    // Issue a set-password token (reusing the password reset table, 7-day expiry).
    const rawToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO password_reset_tokens (agent_id, token, expires_at)
       VALUES ($1, $2, $3)`,
      [agent.id, rawToken, expiresAt],
    );

    // Build the invite link on the public domain (PUBLIC_APP_URL, then REPLIT_DOMAINS).
    const { publicAppUrl } = require('../lib/env');
    const appOrigin = publicAppUrl(req);
    const inviteLink = `${appOrigin}/dashboard/?reset_token=${rawToken}`;

    // Resolve the tenant's company name for a friendlier email.
    let companyName = '';
    try {
      const { rows: tRows } = await pool.query(
        'SELECT company_name FROM tenants WHERE id = $1',
        [req.agent.tenantId],
      );
      companyName = tRows[0]?.company_name || '';
    } catch {
      /* non-fatal */
    }

    const emailSent = await sendAgentInviteEmail({
      to: agent.email,
      name: agent.name,
      inviteLink,
      companyName,
    });

    logger.info(
      { agentId: agent.id, invitedBy: req.agent.id, emailSent },
      'agent_invited',
    );
    return res.status(201).json({
      ...agent,
      email_sent: emailSent,
      // Only expose the link in non-production (dev convenience / no SMTP).
      ...(process.env.NODE_ENV !== 'production' && { invite_link: inviteLink }),
    });
  } catch (err) {
    next(err);
  }
});

// ─── DELETE /api/agents/:id ───────────────────────────────────────────────────
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    if (req.params.id === req.agent.id) {
      return res.status(400).json({ error: 'Cannot remove yourself' });
    }

    // Protect the superadmin account from deletion by any admin / agent
    if (SUPER_ADMIN_EMAIL) {
      const { rows: target } = await pool.query(
        'SELECT email FROM agents WHERE id = $1',
        [req.params.id],
      );
      if (target[0] && target[0].email.toLowerCase() === SUPER_ADMIN_EMAIL) {
        return res.status(403).json({ error: 'Super admin cannot be deleted' });
      }
    }

    const { rowCount } = await pool.query(
      'DELETE FROM agents WHERE id = $1 AND tenant_id = $2',
      [req.params.id, req.agent.tenantId],
    );
    if (!rowCount) return res.status(404).json({ error: 'Agent not found' });
    logger.info(
      { removedId: req.params.id, by: req.agent.id },
      'agent_removed',
    );
    return res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ─── PATCH /api/agents/:id/password ───────────────────────────────────────────
// Admin sets a password directly for an agent in their own tenant. Used when the
// platform email service can't deliver invite / reset links. Tenant-scoped; the
// protected super-admin account can never be targeted by a tenant admin.
router.patch('/:id/password', requireRole('admin'), async (req, res, next) => {
  try {
    const { password } = req.body || {};
    if (!password || String(password).length < 8) {
      return res
        .status(400)
        .json({ error: 'Password must be at least 8 characters' });
    }

    const { rows: target } = await pool.query(
      'SELECT id, email FROM agents WHERE id = $1 AND tenant_id = $2',
      [req.params.id, req.agent.tenantId],
    );
    if (!target.length)
      return res.status(404).json({ error: 'Agent not found' });

    if (await isReservedEmail(target[0].email)) {
      return res
        .status(403)
        .json({ error: 'Super admin password cannot be changed here' });
    }

    const hash = await bcrypt.hash(String(password), 10);
    const { rows } = await pool.query(
      `UPDATE agents SET password_hash = $1, updated_at = NOW()
       WHERE id = $2 AND tenant_id = $3
       RETURNING id, name, email, role`,
      [hash, req.params.id, req.agent.tenantId],
    );
    logger.info(
      { agentId: req.params.id, by: req.agent.id },
      'agent_password_set_by_admin',
    );
    return res.json({ ...rows[0], password_set: true });
  } catch (err) {
    next(err);
  }
});

// ─── PATCH /api/agents/me ─────────────────────────────────────────────────────
router.patch('/me', async (req, res, next) => {
  try {
    const { name, password } = req.body || {};
    if (!name?.trim() && !password) {
      return res
        .status(400)
        .json({ error: 'Provide name or password to update' });
    }
    const updates = [];
    const values = [];
    if (name?.trim()) {
      values.push(name.trim());
      updates.push(`name = $${values.length}`);
    }
    if (password) {
      if (password.length < 8) {
        return res
          .status(400)
          .json({ error: 'Password must be at least 8 characters' });
      }
      const hash = await bcrypt.hash(password, 10);
      values.push(hash);
      updates.push(`password_hash = $${values.length}`);
    }
    values.push(req.agent.id);
    const { rows } = await pool.query(
      `UPDATE agents SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING id, name, email, role`,
      values,
    );
    return res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// ─── PATCH /api/agents/:id ────────────────────────────────────────────────────
// Admin updates an agent's role and/or per-feature permissions. Tenant-scoped;
// the protected super-admin account can never be edited by a tenant admin, and
// admins cannot demote/strip their own access here (use /me for self profile).
router.patch('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const { role, permissions } = req.body || {};
    if (role === undefined && permissions === undefined) {
      return res
        .status(400)
        .json({ error: 'Provide role or permissions to update' });
    }
    if (role !== undefined && !VALID_ROLES.has(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    const { rows: target } = await pool.query(
      'SELECT id, email, role FROM agents WHERE id = $1 AND tenant_id = $2',
      [req.params.id, req.agent.tenantId],
    );
    if (!target.length)
      return res.status(404).json({ error: 'Agent not found' });
    if (
      SUPER_ADMIN_EMAIL &&
      target[0].email.toLowerCase() === SUPER_ADMIN_EMAIL
    ) {
      return res
        .status(403)
        .json({ error: 'Super admin cannot be edited here' });
    }

    const nextRole = role !== undefined ? role : target[0].role;

    const updates = [];
    const values = [];
    if (role !== undefined) {
      values.push(role);
      updates.push(`role = $${values.length}`);
    }
    if (permissions !== undefined) {
      const perms = normalizePermissions(permissions, nextRole);
      values.push(JSON.stringify(perms));
      updates.push(`permissions_json = $${values.length}`);
    }
    values.push(req.params.id, req.agent.tenantId);

    const { rows } = await pool.query(
      `UPDATE agents SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${values.length - 1} AND tenant_id = $${values.length}
       RETURNING id, name, email, role, is_active, permissions_json, created_at`,
      values,
    );
    const updated = rows[0];
    updated.permissions = normalizePermissions(
      updated.permissions_json || {},
      updated.role,
    );
    logger.info(
      { agentId: req.params.id, by: req.agent.id },
      'agent_permissions_updated',
    );
    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
