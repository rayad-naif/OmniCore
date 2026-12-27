'use strict';

/**
 * meta/routes.js — Facebook & Instagram.
 *
 * Public (mounted before the JSON body parser):
 *   GET  /api/meta/webhook          Meta's verification handshake (META_WEBHOOK_VERIFY_TOKEN)
 *   POST /api/meta/webhook          Messenger, Instagram and Lead Ads events (X-Hub-Signature-256 with META_APP_SECRET)
 *   GET  /api/meta/oauth/callback   where Facebook Login returns; redirects to the dashboard
 *
 * Staff (/api/meta):
 *   GET    /status                      (settings: read)
 *   GET    /oauth/url                   (settings: edit)  the Facebook Login link
 *   PATCH  /pages/:id                   (settings: edit)  Messenger / Instagram / Lead Ads switches, brand
 *   DELETE /connection                  (settings: edit)
 *   GET    /leads                       (contacts: read)
 *   GET    /ads/:accountId?preset=      (marketing: read)  totals and campaigns
 *   POST   /ads/:accountId/campaigns/:campaignId  (marketing: edit)  { status } | { daily_budget }
 */

const express = require('express');
const {
  requireAuth,
  requirePermission,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const logger = require('../utils/logger');
const { verifySignature } = require('../channels/whatsapp');
const svc = require('./service');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message })
      : err.status === 502 || err.status === 503
        ? res.status(err.status).json({ error: err.message })
        : next(err),
  );
const T = (req) => req.agent.tenantId;

// ── Public ───────────────────────────────────────────────────────────────────
const publicRouter = express.Router();

publicRouter.get('/webhook', (req, res) => {
  const q = req.query || {};
  const token = svc.verifyToken();
  if (
    !token ||
    q['hub.mode'] !== 'subscribe' ||
    q['hub.verify_token'] !== token
  )
    return res.status(403).end();
  res.type('text/plain').send(String(q['hub.challenge'] || ''));
});

publicRouter.post(
  '/webhook',
  express.raw({ type: '*/*', limit: '2mb' }),
  wrap(async (req, res) => {
    if (
      !verifySignature(
        req.body,
        req.get('x-hub-signature-256'),
        svc.appSecret(),
      )
    ) {
      logger.warn('meta_webhook_bad_signature');
      return res.status(401).end();
    }
    let body;
    try {
      body = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).end();
    }
    // Answer quickly: Meta retries slow or failed deliveries.
    res.sendStatus(200);
    await svc
      .handleWebhook(body)
      .catch((err) => logger.error({ err }, 'meta_webhook_failed'));
  }),
);

publicRouter.get(
  '/oauth/callback',
  wrap(async (req, res) => {
    const base = (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
    const back = (params) =>
      res.redirect(
        `${base}/dashboard/?${new URLSearchParams({ section: 'meta', ...params })}`,
      );
    if (req.query.error) return back({ meta: 'cancelled' });
    try {
      const r = await svc.completeLogin(req.query.code, req.query.state);
      return back({
        meta: 'connected',
        pages: String(r.pages),
        ads: String(r.ad_accounts),
        skipped: String(r.skipped.length),
      });
    } catch (err) {
      logger.warn({ err: err.message }, 'meta_login_failed');
      return back({
        meta: 'error',
        message: String(err.message || 'Facebook login failed').slice(0, 200),
      });
    }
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

const settings = requirePermissionByMethod('settings');
router.get(
  '/status',
  settings,
  wrap(async (req, res) =>
    res.json(
      await svc.status(T(req), { superAdmin: Boolean(req.agent.isSuperAdmin) }),
    ),
  ),
);
router.get('/oauth/url', requirePermission('settings', 'edit'), (req, res) => {
  try {
    res.json({ url: svc.loginUrl(T(req), req.agent.id) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});
router.patch(
  '/pages/:id',
  settings,
  wrap(async (req, res) =>
    res.json(await svc.updatePage(T(req), req.params.id, req.body || {})),
  ),
);
router.delete(
  '/connection',
  settings,
  wrap(async (req, res) => {
    await svc.disconnect(T(req));
    res.json({ ok: true });
  }),
);

router.get(
  '/leads',
  requirePermission('contacts', 'read'),
  wrap(async (req, res) => res.json(await svc.listLeads(T(req), req.query))),
);

const ads = requirePermissionByMethod('marketing');
router.get(
  '/ads/:accountId',
  ads,
  wrap(async (req, res) =>
    res.json(
      await svc.adsOverview(T(req), req.params.accountId, req.query.preset),
    ),
  ),
);
router.post(
  '/ads/:accountId/campaigns/:campaignId',
  ads,
  wrap(async (req, res) =>
    res.json(
      await svc.changeCampaign(
        T(req),
        req.params.accountId,
        req.params.campaignId,
        req.body || {},
      ),
    ),
  ),
);

module.exports = { router, publicRouter };
