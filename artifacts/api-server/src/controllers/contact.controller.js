'use strict';

/**
 * contact.controller.js
 * POST /api/contact — public contact form on the marketing site.
 * Every message is stored, then emailed to PLATFORM_ADMIN_EMAIL (falling back
 * to SUPER_ADMIN_EMAIL). `delivered` tells the form whether the email went out,
 * so it can offer the visitor another way to reach us when it did not.
 */

const { Router } = require('express');
const { pool } = require('../lib/db');
const logger = require('../utils/logger');
const { sendSystemEmail } = require('../services/email.service');
const { validateContactInput } = require('../lib/requestValidation');
const { rateLimit } = require('../middleware/rateLimit');

const router = Router();

let ready = null;
function ensureSchema() {
  ready ??= pool
    .query(
      `CREATE TABLE IF NOT EXISTS contact_requests (
         id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         name       TEXT NOT NULL,
         email      TEXT NOT NULL,
         company    TEXT,
         message    TEXT NOT NULL,
         delivered  BOOLEAN NOT NULL DEFAULT false,
         created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
    )
    .catch((err) => {
      ready = null; // allow a retry on the next request
      throw err;
    });
  return ready;
}

const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );

router.post(
  '/',
  rateLimit({ limit: 20, windowMs: 60 * 60 * 1000 }),
  async (req, res, next) => {
    const input = validateContactInput(req.body);
    if (!input.ok) return res.status(400).json({ error: input.error });
    const { name, email, company, message } = input.value;
    try {
      await ensureSchema();
      const {
        rows: [saved],
      } = await pool.query(
        `INSERT INTO contact_requests (name, email, company, message)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [name, email, company || null, message],
      );

      const delivered = await sendSystemEmail({
        to: process.env.PLATFORM_ADMIN_EMAIL || process.env.SUPER_ADMIN_EMAIL,
        subject: `Website enquiry from ${name.replace(/[\r\n]+/g, ' ')}`,
        title: 'New website enquiry',
        bodyHtml: `<p style="font-size:14px;color:#475569;">
            <strong>Name:</strong> ${escapeHtml(name)}<br/>
            <strong>Email:</strong> ${escapeHtml(email)}<br/>
            <strong>Company:</strong> ${escapeHtml(company || 'Not given')}
          </p>
          <p style="font-size:14px;color:#1e293b;white-space:pre-wrap;">${escapeHtml(message)}</p>`,
        footer: 'Sent from the contact form on the OmniCore website.',
      });
      if (delivered) {
        await pool.query(
          'UPDATE contact_requests SET delivered = true WHERE id = $1',
          [saved.id],
        );
      }
      logger.info({ id: saved.id, delivered }, 'contact_request_received');
      return res.status(201).json({ ok: true, delivered });
    } catch (err) {
      return next(err);
    }
  },
);

module.exports = router;
