'use strict';

/**
 * campaigns/routes.js
 *
 * /api/campaigns (signed in, permission "marketing"; GET = read, others = edit)
 *   GET  /settings · PATCH /settings
 *   GET  /sms-providers/catalog · GET /sms-providers · POST /sms-providers
 *   PATCH|DELETE /sms-providers/:id · POST /sms-providers/:id/test {to}
 *   GET  /audience/count?channel&brandId&seenWithinDays&source
 *   POST /contacts/import {brandId, rows:[{name,email,phone}]}
 *   GET  / · POST / · GET|PATCH|DELETE /:id
 *   POST /:id/test {to} · /:id/send {scheduledAt?} · /:id/cancel · /:id/duplicate
 *   GET  /:id/messages?status
 *
 * Public (no sign-in):
 *   GET  /api/campaigns/u/:token   confirmation page   POST: unsubscribe (also one-click)
 *   GET|POST /api/campaigns/sms/inbound/:key   STOP / START replies from SMS providers
 */

const express = require('express');
const {
  requireAuth,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const { publicAppUrl } = require('../lib/env');
const logger = require('../utils/logger');
const { ensureSchema } = require('./schema');
const { catalog, PROVIDERS } = require('./providers');
const {
  smsSegments,
  MERGE_TAGS,
  verifyUnsubscribeToken,
  escapeHtml,
  normalizePhone,
} = require('./render');
const svc = require('./service');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const T = (req) => req.agent.tenantId;
const by = (req) => req.agent.email;
const sendError = (err, res, next) => {
  if (err.status && err.status < 500)
    return res.status(err.status).json({ error: err.message });
  return next(err);
};

// ── Public ───────────────────────────────────────────────────────────────────
const publicRouter = express.Router();
publicRouter.use(express.urlencoded({ extended: false, limit: '64kb' }));
publicRouter.use(express.json({ limit: '64kb' }));

function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f7fb;color:#1f2937;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
.c{background:#fff;border-radius:12px;padding:32px;max-width:420px;width:100%;box-shadow:0 1px 3px rgba(0,0,0,.08);text-align:center}
h1{font-size:20px;margin:0 0 8px}p{color:#4b5563;line-height:1.5}button{background:#1f2937;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:15px;cursor:pointer}</style>
</head><body><div class="c">${body}</div></body></html>`;
}

publicRouter.get(
  '/u/:token',
  wrap(async (req, res) => {
    await ensureSchema();
    const id = verifyUnsubscribeToken(req.params.token);
    if (!id)
      return res
        .status(400)
        .send(page('Link not valid', '<h1>This link is not valid</h1>'));
    // A page with a button, so link scanners in mail servers can't unsubscribe people.
    res.send(
      page(
        'Unsubscribe',
        `<h1>Unsubscribe?</h1><p>You will stop receiving these marketing emails.</p>
         <form method="post"><button type="submit">Unsubscribe</button></form>`,
      ),
    );
  }),
);

publicRouter.post(
  '/u/:token',
  wrap(async (req, res) => {
    await ensureSchema();
    const id = verifyUnsubscribeToken(req.params.token);
    if (!id)
      return res
        .status(400)
        .send(page('Link not valid', '<h1>This link is not valid</h1>'));
    await svc.unsubscribeMessage(id);
    res.send(
      page(
        'Unsubscribed',
        '<h1>You are unsubscribed</h1><p>You will not receive these emails any more.</p>',
      ),
    );
  }),
);

publicRouter.all(
  '/sms/inbound/:key',
  wrap(async (req, res) => {
    await ensureSchema();
    const { rows } = await require('../lib/db').pool.query(
      `SELECT id, tenant_id, provider FROM sms_providers WHERE inbound_key = $1`,
      [req.params.key],
    );
    if (!rows.length) return res.status(404).end();
    const parsed = PROVIDERS[rows[0].provider]?.inbound(req);
    if (parsed?.from) {
      // Twilio delivers WhatsApp messages to the same webhook, as "whatsapp:+…".
      const viaWhatsApp = /^whatsapp:/i.test(parsed.from);
      if (!viaWhatsApp) {
        const kw = await svc.handleInboundSms(
          req.params.key,
          parsed.from,
          parsed.text,
        );
        if (kw) logger.info({ kw }, 'campaign_sms_keyword');
      }
      // Every reply also lands in the inbox as an SMS or WhatsApp conversation.
      try {
        const settings = await svc.getSettings(rows[0].tenant_id);
        const phone = normalizePhone(
          String(parsed.from).replace(/^whatsapp:/i, ''),
          settings.default_country_code,
        );
        if (phone)
          await require('../channels/service').ingest({
            tenantId: rows[0].tenant_id,
            channel: viaWhatsApp ? 'whatsapp' : 'sms',
            phone,
            text: parsed.text,
            externalId: parsed.id ? `${rows[0].provider}:${parsed.id}` : null,
            account: {
              kind: viaWhatsApp ? 'twilio_whatsapp' : 'sms',
              id: rows[0].id,
            },
          });
      } catch (err) {
        logger.error({ err }, 'inbox_sms_ingest_failed');
      }
    }
    // Twilio expects TwiML; an empty response sends no auto-reply.
    if (rows[0].provider === 'twilio')
      return res.type('text/xml').send('<Response/>');
    return res.json({ ok: true });
  }),
);

// ── Signed in ────────────────────────────────────────────────────────────────
const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  requirePermissionByMethod('marketing'),
);
router.use(
  wrap(async (_req, _res, next) => {
    await ensureSchema();
    next();
  }),
);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.param('id', (_req, res, next, id) =>
  UUID.test(id) ? next() : res.status(404).json({ error: 'Not found' }),
);

router.get(
  '/settings',
  wrap(async (req, res) => res.json(await svc.getSettings(T(req)))),
);
router.patch(
  '/settings',
  wrap(async (req, res, next) => {
    try {
      res.json(await svc.saveSettings(T(req), req.body));
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);

router.get('/sms-providers/catalog', (_req, res) =>
  res.json({ providers: catalog(), mergeTags: MERGE_TAGS }),
);
router.get(
  '/sms-providers',
  wrap(async (req, res) => {
    const base = publicAppUrl(req);
    const list = await svc.listProviders(T(req));
    res.json(
      list.map((p) => ({
        ...p,
        inbound_url: `${base}/api/campaigns/sms/inbound/${p.inbound_key}`,
        inbound_key: undefined,
      })),
    );
  }),
);
router.post(
  '/sms-providers',
  wrap(async (req, res, next) => {
    try {
      res.status(201).json(await svc.saveProvider(T(req), req.body, by(req)));
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.patch(
  '/sms-providers/:id',
  wrap(async (req, res, next) => {
    try {
      res.json(
        await svc.saveProvider(T(req), req.body, by(req), req.params.id),
      );
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.delete(
  '/sms-providers/:id',
  wrap(async (req, res, next) => {
    try {
      await svc.deleteProvider(T(req), req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.post(
  '/sms-providers/:id/test',
  wrap(async (req, res, next) => {
    try {
      res.json(await svc.testProvider(T(req), req.params.id, req.body?.to));
    } catch (err) {
      if (!err.status) err.status = 400; // provider errors are the user's to fix
      sendError(err, res, next);
    }
  }),
);

router.get(
  '/audience/count',
  wrap(async (req, res) => {
    const channel = req.query.channel === 'sms' ? 'sms' : 'email';
    const list = await svc.audienceContacts(T(req), channel, {
      brandId: req.query.brandId,
      seenWithinDays: req.query.seenWithinDays,
      source: req.query.source,
    });
    res.json({ count: list.length });
  }),
);

router.post(
  '/contacts/import',
  wrap(async (req, res, next) => {
    try {
      res.json(
        await svc.importContacts(T(req), req.body?.brandId, req.body?.rows),
      );
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);

router.post('/sms/segments', (req, res) =>
  res.json(smsSegments(req.body?.text)),
);

router.get(
  '/',
  wrap(async (req, res) => res.json(await svc.listCampaigns(T(req)))),
);
router.post(
  '/',
  wrap(async (req, res, next) => {
    try {
      res.status(201).json(await svc.createCampaign(T(req), req.body, by(req)));
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.get(
  '/:id',
  wrap(async (req, res) => {
    const c = await svc.getCampaign(T(req), req.params.id);
    if (!c) return res.status(404).json({ error: 'Campaign not found' });
    const problems = ['draft', 'scheduled'].includes(c.status)
      ? await svc.readinessProblems(T(req), c)
      : [];
    return res.json({ ...c, base_url: undefined, problems });
  }),
);
router.patch(
  '/:id',
  wrap(async (req, res, next) => {
    try {
      res.json(await svc.updateCampaign(T(req), req.params.id, req.body));
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.delete(
  '/:id',
  wrap(async (req, res, next) => {
    try {
      await svc.deleteCampaign(T(req), req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.post(
  '/:id/test',
  wrap(async (req, res, next) => {
    try {
      res.json(await svc.sendTest(T(req), req.params.id, req.body?.to));
    } catch (err) {
      if (!err.status) err.status = 400;
      sendError(err, res, next);
    }
  }),
);
router.post(
  '/:id/send',
  wrap(async (req, res, next) => {
    try {
      res.json(
        await svc.scheduleCampaign(
          T(req),
          req.params.id,
          req.body?.scheduledAt,
          publicAppUrl(req),
        ),
      );
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.post(
  '/:id/cancel',
  wrap(async (req, res, next) => {
    try {
      res.json(await svc.cancelCampaign(T(req), req.params.id));
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.post(
  '/:id/duplicate',
  wrap(async (req, res, next) => {
    try {
      res
        .status(201)
        .json(await svc.duplicateCampaign(T(req), req.params.id, by(req)));
    } catch (err) {
      sendError(err, res, next);
    }
  }),
);
router.get(
  '/:id/messages',
  wrap(async (req, res) =>
    res.json(await svc.listMessages(T(req), req.params.id, req.query.status)),
  ),
);

module.exports = { router, publicRouter };
