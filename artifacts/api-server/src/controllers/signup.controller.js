'use strict';

const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../lib/db');
const { emailInUse, isReservedEmail, lockEmail } = require('../lib/accounts');
const { validateSignupInput } = require('../lib/requestValidation');
const { rateLimit } = require('../middleware/rateLimit');

const router = Router();

const TRIAL_DAYS = 14;

/**
 * POST /api/auth/signup
 * Body: { companyName, adminName, adminEmail, password }
 * Creates a workspace on a 14-day trial, its admin and a first brand.
 */
router.post(
  '/',
  rateLimit({ limit: 20, windowMs: 60 * 60 * 1000 }),
  async (req, res, next) => {
    // Agencies create their clients' workspaces themselves.
    const { agencyForHost } = require('../lib/agencies');
    if (await agencyForHost(req.headers.host).catch(() => null))
      return res
        .status(403)
        .json({ error: 'Ask your provider to create your account.' });
    const input = validateSignupInput(req.body);
    if (!input.ok) return res.status(400).json({ error: input.error });
    const { companyName, adminName, adminEmail, password } = input.value;

    let client;
    try {
      const passwordHash = await bcrypt.hash(password, 12);
      client = await pool.connect();
      await client.query('BEGIN');
      await lockEmail(adminEmail, client);
      if (
        (await emailInUse(adminEmail, client)) ||
        (await isReservedEmail(adminEmail, client))
      ) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Email already registered' });
      }

      const {
        rows: [tenant],
      } = await client.query(
        `INSERT INTO tenants (company_name, subscription_status, trial_ends_at)
         VALUES ($1, 'trialing', NOW() + make_interval(days => $2))
         RETURNING id`,
        [companyName, TRIAL_DAYS],
      );
      await client.query(
        `INSERT INTO agents (tenant_id, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, 'admin')`,
        [tenant.id, adminName, adminEmail, passwordHash],
      );
      await client.query(
        'INSERT INTO brands (tenant_id, brand_name) VALUES ($1, $2)',
        [tenant.id, companyName],
      );

      await client.query('COMMIT');
      return res.status(201).json({ tenantId: tenant.id, success: true });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return next(err);
    } finally {
      client?.release();
    }
  },
);

module.exports = router;
