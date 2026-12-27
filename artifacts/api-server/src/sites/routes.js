'use strict';

/**
 * sites/routes.js — /api/sites (permission "sites").
 *
 *   GET  /catalog                         blocks and templates
 *   GET  / · POST / { name, template, slug? }
 *   GET  /:id · PATCH /:id { name, slug, kind, theme, seo } · DELETE /:id
 *   POST /:id/publish · POST /:id/unpublish
 *   GET  /:id/preview-token               a 2-hour link for drafts
 *   POST /:id/pages · PATCH /:id/pages/:pageId { title, path, blocks, seo } · DELETE /:id/pages/:pageId
 *   POST /:id/pages/order { ids }
 *   GET  /:id/submissions · GET /:id/submissions.csv
 */

const express = require('express');
const {
  requireAuth,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const svc = require('./service');
const { BLOCKS, FORM_FIELDS } = require('./blocks');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message })
      : next(err),
  );
const T = (req) => req.agent.tenantId;

const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  requirePermissionByMethod('sites'),
  wrap(async (_req, _res, next) => {
    await svc.ensureSchema();
    next();
  }),
);
router.param('id', (_req, res, next, id) =>
  svc.isId(id) ? next() : res.status(404).json({ error: 'Not found' }),
);
router.param('pageId', (_req, res, next, id) =>
  svc.isId(id) ? next() : res.status(404).json({ error: 'Not found' }),
);

router.get('/catalog', (_req, res) =>
  res.json({
    blocks: BLOCKS,
    form_fields: FORM_FIELDS,
    templates: Object.entries(svc.TEMPLATES).map(([key, t]) => ({
      key,
      label: t.label,
      description: t.description,
      kind: t.kind,
      pages: t.pages.length,
    })),
  }),
);
router.get(
  '/',
  wrap(async (req, res) => res.json(await svc.list(T(req)))),
);
router.post(
  '/',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.create(T(req), req.agent.id, req.body || {})),
  ),
);
router.get(
  '/:id',
  wrap(async (req, res) => res.json(await svc.get(T(req), req.params.id))),
);
router.patch(
  '/:id',
  wrap(async (req, res) =>
    res.json(await svc.update(T(req), req.params.id, req.body || {})),
  ),
);
router.delete(
  '/:id',
  wrap(async (req, res) => {
    await svc.remove(T(req), req.params.id);
    res.json({ ok: true });
  }),
);
router.post(
  '/:id/publish',
  wrap(async (req, res) =>
    res.json(await svc.setPublished(T(req), req.params.id, true)),
  ),
);
router.post(
  '/:id/unpublish',
  wrap(async (req, res) =>
    res.json(await svc.setPublished(T(req), req.params.id, false)),
  ),
);
router.get(
  '/:id/preview-token',
  wrap(async (req, res) => {
    await svc.get(T(req), req.params.id);
    res.json({ token: svc.previewToken(req.params.id) });
  }),
);
router.post(
  '/:id/pages',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.addPage(T(req), req.params.id, req.body || {})),
  ),
);
router.post(
  '/:id/pages/order',
  wrap(async (req, res) =>
    res.json(await svc.reorderPages(T(req), req.params.id, req.body?.ids)),
  ),
);
router.patch(
  '/:id/pages/:pageId',
  wrap(async (req, res) =>
    res.json(
      await svc.updatePage(
        T(req),
        req.params.id,
        req.params.pageId,
        req.body || {},
      ),
    ),
  ),
);
router.delete(
  '/:id/pages/:pageId',
  wrap(async (req, res) =>
    res.json(await svc.deletePage(T(req), req.params.id, req.params.pageId)),
  ),
);
router.get(
  '/:id/submissions',
  wrap(async (req, res) =>
    res.json(await svc.submissions(T(req), req.params.id, req.query)),
  ),
);
router.get(
  '/:id/submissions.csv',
  wrap(async (req, res) => {
    const rows = await svc.submissions(T(req), req.params.id, { limit: 1000 });
    res
      .set('Content-Disposition', 'attachment; filename="submissions.csv"')
      .type('text/csv')
      .send(svc.toCsv(rows));
  }),
);

module.exports = { router };
