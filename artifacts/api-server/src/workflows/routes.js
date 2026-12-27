'use strict';

/**
 * workflows/routes.js — /api/workflows (permission "automation").
 *
 *   GET    /catalog                 triggers, steps, merge tags, templates
 *   GET    /  · POST / { name, template?, trigger?, steps? }
 *   GET    /:id · PATCH /:id { name, trigger, steps, allow_reentry } · DELETE /:id
 *   POST   /:id/status { status: active | paused }
 *   POST   /:id/run { visitor_id }  start for one contact (test or manual)
 *   GET    /:id/runs · POST /runs/:runId/cancel
 */

const express = require('express');
const {
  requireAuth,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const svc = require('./service');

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
  requirePermissionByMethod('automation'),
  wrap(async (_req, _res, next) => {
    await svc.ensureSchema();
    next();
  }),
);
router.param('id', (_req, res, next, id) =>
  svc.isId(id) ? next() : res.status(404).json({ error: 'Not found' }),
);

router.get('/catalog', (_req, res) => res.json(svc.catalog()));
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
  wrap(async (req, res) => {
    const w = await svc.get(T(req), req.params.id);
    if (!w) return res.status(404).json({ error: 'Workflow not found' });
    res.json({ ...w, problems: svc.problems(w) });
  }),
);
router.patch(
  '/:id',
  wrap(async (req, res) => {
    const w = await svc.update(T(req), req.params.id, req.body || {});
    res.json({ ...w, problems: svc.problems(w) });
  }),
);
router.delete(
  '/:id',
  wrap(async (req, res) => {
    await svc.remove(T(req), req.params.id);
    res.json({ ok: true });
  }),
);
router.post(
  '/:id/status',
  wrap(async (req, res) =>
    res.json(await svc.setStatus(T(req), req.params.id, req.body?.status)),
  ),
);
router.post(
  '/:id/run',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        await svc.startManually(T(req), req.params.id, req.body?.visitor_id),
      ),
  ),
);
router.get(
  '/:id/runs',
  wrap(async (req, res) =>
    res.json(await svc.runs(T(req), req.params.id, req.query)),
  ),
);
router.post(
  '/runs/:runId/cancel',
  wrap(async (req, res) => {
    await svc.cancelRun(T(req), req.params.runId);
    res.json({ ok: true });
  }),
);

module.exports = { router };
