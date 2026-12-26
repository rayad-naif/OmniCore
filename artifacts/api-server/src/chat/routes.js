'use strict';

/**
 * chat/routes.js — /api/chat (any signed-in team member).
 *
 *   GET  /channels · GET /channels/browse · POST /channels {name, topic, private, member_ids}
 *   POST /dms {member_ids}
 *   PATCH /channels/:id {name, topic, archived, add_member_ids} · GET /channels/:id/members
 *   POST /channels/:id/join · /leave · /read · /mute {muted}
 *   GET  /channels/:id/messages?before · POST /channels/:id/messages {body, parent_id, mentions, mention_all, attachments}
 *   GET  /messages/:id/thread · PATCH /messages/:id {body} · DELETE /messages/:id · POST /messages/:id/react {emoji}
 *   GET  /search?q · GET /unread · GET /people (team with online status)
 *
 * Real-time: "chat:event" { type: 'message'|'edit'|'delete'|'reaction', channel_id, message }
 * goes only to the channel's audience (everyone for public channels, members otherwise).
 */

const express = require('express');
const { requireAuth, applyWorkspaceOverride } = require('../middleware/auth');
const { pool } = require('../lib/db');
const svc = require('./service');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message })
      : next(err),
  );
const T = (req) => req.agent.tenantId;
const A = (req) => req.agent.id;

async function emit(type, result) {
  try {
    const ids = await svc.audience(result.channel);
    require('../services/socket.service').broadcastToAgents(ids, 'chat:event', {
      type,
      channel_id: result.channel.id,
      message: result.message,
    });
  } catch {
    /* real-time is best effort */
  }
}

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

router.get(
  '/channels',
  wrap(async (req, res) => res.json(await svc.myChannels(T(req), A(req)))),
);
router.get(
  '/channels/browse',
  wrap(async (req, res) => res.json(await svc.browse(T(req), A(req)))),
);
router.post(
  '/channels',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.createChannel(T(req), A(req), req.body || {})),
  ),
);
router.post(
  '/dms',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.openDm(T(req), A(req), req.body?.member_ids)),
  ),
);
router.patch(
  '/channels/:id',
  wrap(async (req, res) =>
    res.json(
      await svc.updateChannel(T(req), req.agent, req.params.id, req.body || {}),
    ),
  ),
);
router.get(
  '/channels/:id/members',
  wrap(async (req, res) =>
    res.json(await svc.channelMembers(T(req), A(req), req.params.id)),
  ),
);
for (const [path, fn] of [
  ['join', (req) => svc.join(T(req), A(req), req.params.id)],
  ['leave', (req) => svc.leave(T(req), A(req), req.params.id)],
  ['read', (req) => svc.markRead(T(req), A(req), req.params.id)],
  [
    'mute',
    (req) =>
      svc.setMuted(T(req), A(req), req.params.id, req.body?.muted !== false),
  ],
])
  router.post(
    `/channels/:id/${path}`,
    wrap(async (req, res) => {
      await fn(req);
      res.json({ ok: true });
    }),
  );
router.get(
  '/channels/:id/messages',
  wrap(async (req, res) =>
    res.json(await svc.messages(T(req), A(req), req.params.id, req.query)),
  ),
);
router.post(
  '/channels/:id/messages',
  wrap(async (req, res) => {
    const r = await svc.send(T(req), req.agent, req.params.id, req.body || {});
    void emit('message', r);
    res.status(201).json(r.message);
  }),
);
router.get(
  '/messages/:id/thread',
  wrap(async (req, res) =>
    res.json(await svc.thread(T(req), A(req), req.params.id)),
  ),
);
router.patch(
  '/messages/:id',
  wrap(async (req, res) => {
    const r = await svc.edit(T(req), req.agent, req.params.id, req.body?.body);
    void emit('edit', r);
    res.json(r.message);
  }),
);
router.delete(
  '/messages/:id',
  wrap(async (req, res) => {
    const r = await svc.remove(T(req), req.agent, req.params.id);
    void emit('delete', r);
    res.json({ ok: true });
  }),
);
router.post(
  '/messages/:id/react',
  wrap(async (req, res) => {
    const r = await svc.react(
      T(req),
      req.agent,
      req.params.id,
      req.body?.emoji,
    );
    void emit('reaction', r);
    res.json(r.message);
  }),
);
router.get(
  '/search',
  wrap(async (req, res) =>
    res.json(await svc.search(T(req), A(req), req.query.q)),
  ),
);
router.get(
  '/unread',
  wrap(async (req, res) =>
    res.json({ unread: await svc.unreadTotal(T(req), A(req)) }),
  ),
);
router.get(
  '/people',
  wrap(async (req, res) => {
    const online = new Set(
      require('../services/socket.service').getOnlineAgentIds(),
    );
    const { rows } = await pool.query(
      `SELECT id, name, email, role FROM agents WHERE tenant_id = $1 AND is_active ORDER BY name`,
      [T(req)],
    );
    res.json(rows.map((a) => ({ ...a, online: online.has(a.id) })));
  }),
);

module.exports = { router };
