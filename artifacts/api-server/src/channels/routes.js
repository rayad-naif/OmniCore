'use strict';

/**
 * channels/routes.js — SMS and WhatsApp in the inbox.
 *
 * Staff (/api/channels):
 *   GET    /whatsapp/accounts                 (settings: read)
 *   POST   /whatsapp/accounts                 (settings: edit)  connect a WhatsApp Cloud number
 *   PATCH  /whatsapp/accounts/:id · DELETE /whatsapp/accounts/:id
 *   GET    /send-options                      (inbox) numbers you can send from
 *   GET    /whatsapp/accounts/:id/templates   (inbox) approved templates for a number
 *   GET    /brands                            (inbox) brands, for the number form
 *   POST   /conversations                     (inbox: edit) start a conversation with a phone number
 *   GET    /conversations/:id/whatsapp        (inbox) 24-hour window + templates
 *   POST   /conversations/:id/whatsapp-template (inbox: edit)
 *
 * Public (mounted before the JSON body parser, so signatures see the raw body):
 *   GET  /api/whatsapp/webhook/:key   Meta's verification handshake
 *   POST /api/whatsapp/webhook/:key   messages and delivery receipts (X-Hub-Signature-256 checked)
 */

const express = require('express');
const {
  requireAuth,
  requirePermission,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const logger = require('../utils/logger');
const svc = require('./service');
const wa = require('./whatsapp');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message, code: err.code })
      : next(err),
  );
const T = (req) => req.agent.tenantId;

// ── Public webhook ───────────────────────────────────────────────────────────
const webhookRouter = express.Router();

webhookRouter.get(
  '/webhook/:key',
  wrap(async (req, res) => {
    await svc.ensureSchema();
    const acc = await svc.accountByKey(req.params.key);
    const q = req.query || {};
    if (
      !acc ||
      q['hub.mode'] !== 'subscribe' ||
      q['hub.verify_token'] !== acc.verify_token
    )
      return res.status(403).end();
    res.type('text/plain').send(String(q['hub.challenge'] || ''));
  }),
);

webhookRouter.post(
  '/webhook/:key',
  express.raw({ type: '*/*', limit: '2mb' }),
  wrap(async (req, res) => {
    await svc.ensureSchema();
    const acc = await svc.accountByKey(req.params.key);
    if (!acc) return res.status(404).end();
    if (
      !wa.verifySignature(
        req.body,
        req.get('x-hub-signature-256'),
        acc.app_secret,
      )
    ) {
      logger.warn({ account: acc.id }, 'whatsapp_webhook_bad_signature');
      return res.status(401).end();
    }
    let body;
    try {
      body = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).end();
    }
    // Answer Meta quickly; it retries slow or failed deliveries.
    res.sendStatus(200);
    const { messages, statuses } = wa.parseWebhook(body);
    // One Meta app can serve several numbers: use the number the message was sent to.
    const { pool } = require('../lib/db');
    const { rows: accounts } = await pool.query(
      `SELECT id, phone_number_id, brand_id FROM whatsapp_accounts WHERE tenant_id = $1`,
      [acc.tenant_id],
    );
    const byNumber = new Map(accounts.map((a) => [a.phone_number_id, a]));
    for (const m of messages) {
      const target = byNumber.get(m.phoneNumberId);
      if (!target) continue;
      try {
        await svc.ingest({
          tenantId: acc.tenant_id,
          brandId: target.brand_id,
          channel: 'whatsapp',
          phone: m.from,
          name: m.name,
          text: m.text,
          externalId: m.id ? `wa:${m.id}` : null,
          account: { kind: 'whatsapp_cloud', id: target.id },
        });
      } catch (err) {
        logger.error({ err }, 'whatsapp_ingest_failed');
      }
    }
    if (statuses.length)
      await svc
        .updateStatuses(acc.tenant_id, statuses)
        .catch((err) => logger.error({ err }, 'whatsapp_status_failed'));
  }),
);

// ── Staff ────────────────────────────────────────────────────────────────────
const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  wrap(async (_req, _res, next) => {
    await svc.ensureSchema();
    next();
  }),
);
router.param('id', (_req, res, next, id) =>
  svc.isId(id) ? next() : res.status(404).json({ error: 'Not found' }),
);

const settings = requirePermissionByMethod('settings');
router.get(
  '/whatsapp/accounts',
  settings,
  wrap(async (req, res) => res.json(await svc.listAccounts(T(req), req))),
);
router.post(
  '/whatsapp/accounts',
  settings,
  wrap(async (req, res) =>
    res.status(201).json(await svc.saveAccount(T(req), req.body || {}, req)),
  ),
);
router.patch(
  '/whatsapp/accounts/:id',
  settings,
  wrap(async (req, res) =>
    res.json(await svc.saveAccount(T(req), req.body || {}, req, req.params.id)),
  ),
);
router.delete(
  '/whatsapp/accounts/:id',
  settings,
  wrap(async (req, res) => {
    await svc.deleteAccount(T(req), req.params.id);
    res.json({ ok: true });
  }),
);

router.get(
  '/whatsapp/accounts/:id/templates',
  requirePermission('inbox', 'read'),
  wrap(async (req, res) =>
    res.json(await svc.templatesForAccount(T(req), req.params.id)),
  ),
);
router.get(
  '/brands',
  requirePermission('inbox', 'read'),
  wrap(async (req, res) => res.json(await svc.brands(T(req)))),
);
router.get(
  '/send-options',
  requirePermission('inbox', 'read'),
  wrap(async (req, res) => res.json(await svc.sendOptions(T(req), req))),
);
router.post(
  '/conversations',
  requirePermission('inbox', 'edit'),
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.startConversation(T(req), req.agent.id, req.body || {})),
  ),
);
router.get(
  '/conversations/:id/whatsapp',
  requirePermission('inbox', 'read'),
  wrap(async (req, res) => {
    const conv = await svc.conversationRow(T(req), req.params.id);
    if (!conv || conv.channel !== 'whatsapp')
      return res.status(404).json({ error: 'Not a WhatsApp conversation' });
    const kind = conv.channel_account?.kind || null;
    res.json({
      kind,
      window: svc.windowInfo(conv),
      templates_supported: kind === 'whatsapp_cloud',
    });
  }),
);
router.get(
  '/conversations/:id/whatsapp-templates',
  requirePermission('inbox', 'read'),
  wrap(async (req, res) =>
    res.json(await svc.templatesFor(T(req), req.params.id)),
  ),
);
router.post(
  '/conversations/:id/whatsapp-template',
  requirePermission('inbox', 'edit'),
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        await svc.sendTemplateTo(
          T(req),
          req.agent.id,
          req.params.id,
          req.body || {},
        ),
      ),
  ),
);

module.exports = { router, webhookRouter };
