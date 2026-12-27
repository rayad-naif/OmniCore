'use strict';

/**
 * crm/routes.js — /api/crm (permission "crm"; GET needs read, changes need edit).
 *
 *   GET    /pipelines · POST /pipelines · PATCH /pipelines/:id · DELETE /pipelines/:id
 *   GET    /summary?pipeline_id
 *   GET    /opportunities?pipeline_id&status&owner_id&q · POST /opportunities
 *   GET    /opportunities/:id · PATCH /opportunities/:id · DELETE /opportunities/:id
 *   POST   /opportunities/:id/notes { body }
 *   GET    /tasks?scope=mine|all&status=open|done|all · POST /tasks · PATCH /tasks/:id · DELETE /tasks/:id
 *   GET    /contacts?q&tag · GET /contacts/:id · PUT /contacts/:id/tags { tags }
 *   GET    /tags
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
const A = (req) => req.agent.id;

const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  requirePermissionByMethod('crm'),
  wrap(async (_req, _res, next) => {
    await svc.ensureSchema();
    next();
  }),
);
router.param('id', (_req, res, next, id) =>
  svc.isId(id) ? next() : res.status(404).json({ error: 'Not found' }),
);

router.get(
  '/pipelines',
  wrap(async (req, res) => res.json(await svc.pipelines(T(req)))),
);
router.post(
  '/pipelines',
  wrap(async (req, res) =>
    res.status(201).json(await svc.createPipeline(T(req), req.body || {})),
  ),
);
router.patch(
  '/pipelines/:id',
  wrap(async (req, res) =>
    res.json(await svc.updatePipeline(T(req), req.params.id, req.body || {})),
  ),
);
router.delete(
  '/pipelines/:id',
  wrap(async (req, res) => {
    await svc.deletePipeline(T(req), req.params.id);
    res.json({ ok: true });
  }),
);
router.get(
  '/summary',
  wrap(async (req, res) =>
    res.json(await svc.summary(T(req), A(req), req.query.pipeline_id)),
  ),
);

router.get(
  '/opportunities',
  wrap(async (req, res) =>
    res.json(await svc.listOpportunities(T(req), req.query)),
  ),
);
router.post(
  '/opportunities',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.createOpportunity(T(req), A(req), req.body || {})),
  ),
);
router.get(
  '/opportunities/:id',
  wrap(async (req, res) =>
    res.json(await svc.opportunityDetail(T(req), req.params.id)),
  ),
);
router.patch(
  '/opportunities/:id',
  wrap(async (req, res) =>
    res.json(
      await svc.updateOpportunity(
        T(req),
        A(req),
        req.params.id,
        req.body || {},
      ),
    ),
  ),
);
router.delete(
  '/opportunities/:id',
  wrap(async (req, res) => {
    await svc.deleteOpportunity(T(req), req.params.id);
    res.json({ ok: true });
  }),
);
router.post(
  '/opportunities/:id/notes',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.addNote(T(req), A(req), req.params.id, req.body?.body)),
  ),
);

router.get(
  '/tasks',
  wrap(async (req, res) =>
    res.json(await svc.listTasks(T(req), A(req), req.query)),
  ),
);
router.post(
  '/tasks',
  wrap(async (req, res) =>
    res.status(201).json(await svc.createTask(T(req), A(req), req.body || {})),
  ),
);
router.patch(
  '/tasks/:id',
  wrap(async (req, res) =>
    res.json(
      await svc.updateTask(T(req), A(req), req.params.id, req.body || {}),
    ),
  ),
);
router.delete(
  '/tasks/:id',
  wrap(async (req, res) => {
    await svc.deleteTask(T(req), req.params.id);
    res.json({ ok: true });
  }),
);

router.get(
  '/contacts',
  wrap(async (req, res) =>
    res.json(await svc.searchContacts(T(req), req.query)),
  ),
);
router.get(
  '/contacts/:id',
  wrap(async (req, res) =>
    res.json(await svc.contactCrm(T(req), req.params.id)),
  ),
);
router.put(
  '/contacts/:id/tags',
  wrap(async (req, res) =>
    res.json(await svc.setTags(T(req), req.params.id, req.body?.tags)),
  ),
);
router.get(
  '/tags',
  wrap(async (req, res) => res.json(await svc.allTags(T(req)))),
);

module.exports = { router };
