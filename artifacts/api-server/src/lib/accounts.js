'use strict';

/**
 * accounts.js
 * Rules about who may hold an account email. Sign-in looks accounts up by email
 * alone, and super admin rights are granted by email, so an email must never be
 * registered twice and reserved emails must never be self-registered.
 */

const { pool } = require('./db');

const normalizeEmail = (email) =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

/** True when an agent in any workspace already uses this email. */
async function emailInUse(email, db = pool) {
  const { rows } = await db.query(
    'SELECT 1 FROM agents WHERE lower(email) = $1 LIMIT 1',
    [normalizeEmail(email)],
  );
  return rows.length > 0;
}

/** True when the email carries platform super admin rights. */
async function isReservedEmail(email, db = pool) {
  const normalized = normalizeEmail(email);
  if (normalized === normalizeEmail(process.env.SUPER_ADMIN_EMAIL))
    return Boolean(normalized);
  const { rows } = await db.query(
    'SELECT 1 FROM super_admin_emails WHERE lower(email) = $1 AND is_active = TRUE LIMIT 1',
    [normalized],
  );
  return rows.length > 0;
}

/** Serialises account creation per email until the transaction ends. */
async function lockEmail(email, client) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `agent_email:${normalizeEmail(email)}`,
  ]);
}

module.exports = { normalizeEmail, emailInUse, isReservedEmail, lockEmail };
