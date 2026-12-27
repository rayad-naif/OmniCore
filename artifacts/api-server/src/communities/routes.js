'use strict';

/**
 * communities/routes.js
 *
 * Staff: /api/communities (signed in, permission "communities"; GET read, others edit)
 *   GET / · POST / · GET|PATCH /:id · PUT /:id/spaces
 *   GET /:id/members?status&q · PATCH /:id/members/:memberId · POST /:id/invite {emails}
 *   GET /:id/posts · POST /:id/posts · DELETE /:id/posts/:postId · POST /:id/posts/:postId/pin
 *   GET /:id/posts/:postId/comments · POST /:id/posts/:postId/comments · DELETE /:id/comments/:commentId
 *   GET /:id/courses · POST /:id/courses · GET|PATCH|DELETE /:id/courses/:courseId
 *   POST /:id/courses/:courseId/modules · PATCH|DELETE /:id/modules/:moduleId
 *   POST /:id/modules/:moduleId/lessons · GET|PATCH|DELETE /:id/lessons/:lessonId
 *
 * Members: /api/community/:slug (Authorization: Bearer <member session>)
 *   GET / (about + me) · POST /join {email,name} · POST /verify {token} · POST /logout
 *   GET /feed?spaceId&before · POST /posts · DELETE /posts/:id
 *   GET /posts/:id/comments · POST /posts/:id/comments · DELETE /comments/:id
 *   POST /like {target, id} · GET /leaderboard · PATCH /me {name,bio}
 *   GET /courses · GET /courses/:id · GET /lessons/:id · POST /lessons/:id/progress {done}
 *
 * Page: /community/:slug (page.js)
 */

const express = require('express');
const {
  requireAuth,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const { pool } = require('../lib/db');
const { publicAppUrl } = require('../lib/env');
const { ensureSchema } = require('./schema');
const svc = require('./service');
const { levelFor, DEFAULT_LEVEL_NAMES, LEVEL_POINTS } = require('./util');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message })
      : next(err),
  );
const ready = wrap(async (_req, _res, next) => {
  await ensureSchema();
  next();
});
const T = (req) => req.agent.tenantId;

// ── Staff ────────────────────────────────────────────────────────────────────
const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  requirePermissionByMethod('communities'),
  ready,
);
for (const p of [
  'id',
  'memberId',
  'postId',
  'commentId',
  'courseId',
  'moduleId',
  'lessonId',
])
  router.param(p, (_req, res, next, v) =>
    svc.isId(v) ? next() : res.status(404).json({ error: 'Not found' }),
  );
const community = wrap(async (req, res, next) => {
  const c = await svc.get(T(req), req.params.id);
  if (!c) return res.status(404).json({ error: 'Community not found' });
  req.community = c;
  return next();
});
const staff = (req) => ({ staff: req.agent.name || req.agent.email });
const withUrl = (req, c) =>
  c && { ...c, portal_url: `${publicAppUrl(req)}/community/${c.slug}` };

router.get(
  '/',
  wrap(async (req, res) =>
    res.json((await svc.list(T(req))).map((c) => withUrl(req, c))),
  ),
);
router.post(
  '/',
  wrap(async (req, res) =>
    res.status(201).json(withUrl(req, await svc.save(T(req), req.body))),
  ),
);
router.get(
  '/:id',
  community,
  wrap(async (req, res) =>
    res.json({
      ...withUrl(req, req.community),
      spaces: await svc.spaces(req.community.id),
    }),
  ),
);
router.patch(
  '/:id',
  community,
  wrap(async (req, res) =>
    res.json(withUrl(req, await svc.save(T(req), req.body, req.params.id))),
  ),
);
router.put(
  '/:id/spaces',
  community,
  wrap(async (req, res) =>
    res.json(await svc.saveSpaces(T(req), req.params.id, req.body?.spaces)),
  ),
);
router.get(
  '/:id/members',
  community,
  wrap(async (req, res) =>
    res.json(await svc.members(T(req), req.params.id, req.query)),
  ),
);
router.patch(
  '/:id/members/:memberId',
  community,
  wrap(async (req, res) =>
    res.json(
      await svc.updateMember(
        T(req),
        req.params.id,
        req.params.memberId,
        req.body,
      ),
    ),
  ),
);
router.post(
  '/:id/invite',
  community,
  wrap(async (req, res) =>
    res.json(await svc.invite(T(req), req.params.id, req.body?.emails)),
  ),
);
router.get(
  '/:id/posts',
  community,
  wrap(async (req, res) =>
    res.json(await svc.feed(req.community.id, null, req.query)),
  ),
);
router.post(
  '/:id/posts',
  community,
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.createPost(req.community.id, staff(req), req.body)),
  ),
);
router.delete(
  '/:id/posts/:postId',
  community,
  wrap(async (req, res) => {
    await svc.remove(req.community.id, staff(req), 'post', req.params.postId);
    res.json({ ok: true });
  }),
);
router.post(
  '/:id/posts/:postId/pin',
  community,
  wrap(async (req, res) => {
    await svc.setPinned(
      req.community.id,
      req.params.postId,
      req.body?.pinned !== false,
    );
    res.json({ ok: true });
  }),
);
router.get(
  '/:id/posts/:postId/comments',
  community,
  wrap(async (req, res) =>
    res.json(await svc.comments(req.params.postId, null)),
  ),
);
router.post(
  '/:id/posts/:postId/comments',
  community,
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        await svc.addComment(
          req.community.id,
          req.params.postId,
          staff(req),
          req.body,
        ),
      ),
  ),
);
router.delete(
  '/:id/comments/:commentId',
  community,
  wrap(async (req, res) => {
    await svc.remove(
      req.community.id,
      staff(req),
      'comment',
      req.params.commentId,
    );
    res.json({ ok: true });
  }),
);
router.get(
  '/:id/courses',
  community,
  wrap(async (req, res) =>
    res.json(await svc.courses(req.community.id, { includeDrafts: true })),
  ),
);
router.post(
  '/:id/courses',
  community,
  wrap(async (req, res) =>
    res.status(201).json(await svc.saveCourse(req.community.id, req.body)),
  ),
);
router.get(
  '/:id/courses/:courseId',
  community,
  wrap(async (req, res) => {
    const c = await svc.courseTree(req.community.id, req.params.courseId, {
      includeDrafts: true,
    });
    return c
      ? res.json(c)
      : res.status(404).json({ error: 'Course not found' });
  }),
);
router.patch(
  '/:id/courses/:courseId',
  community,
  wrap(async (req, res) =>
    res.json(
      await svc.saveCourse(req.community.id, req.body, req.params.courseId),
    ),
  ),
);
router.delete(
  '/:id/courses/:courseId',
  community,
  wrap(async (req, res) => {
    await svc.deleteCourse(req.community.id, req.params.courseId);
    res.json({ ok: true });
  }),
);
router.post(
  '/:id/courses/:courseId/modules',
  community,
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        await svc.saveModule(req.community.id, req.params.courseId, req.body),
      ),
  ),
);
router.patch(
  '/:id/modules/:moduleId',
  community,
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT course_id FROM community_modules WHERE id = $1`,
      [req.params.moduleId],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Module not found' });
    return res.json(
      await svc.saveModule(
        req.community.id,
        rows[0].course_id,
        req.body,
        req.params.moduleId,
      ),
    );
  }),
);
router.delete(
  '/:id/modules/:moduleId',
  community,
  wrap(async (req, res) => {
    await svc.deleteModule(req.community.id, req.params.moduleId);
    res.json({ ok: true });
  }),
);
router.post(
  '/:id/modules/:moduleId/lessons',
  community,
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        await svc.saveLesson(req.community.id, req.params.moduleId, req.body),
      ),
  ),
);
router.get(
  '/:id/lessons/:lessonId',
  community,
  wrap(async (req, res) => {
    const l = await svc.lesson(req.community.id, req.params.lessonId, {
      includeDrafts: true,
    });
    return l
      ? res.json(l)
      : res.status(404).json({ error: 'Lesson not found' });
  }),
);
router.patch(
  '/:id/lessons/:lessonId',
  community,
  wrap(async (req, res) =>
    res.json(
      await svc.saveLesson(
        req.community.id,
        req.body?.module_id,
        req.body,
        req.params.lessonId,
      ),
    ),
  ),
);
router.delete(
  '/:id/lessons/:lessonId',
  community,
  wrap(async (req, res) => {
    await svc.deleteLesson(req.community.id, req.params.lessonId);
    res.json({ ok: true });
  }),
);

// ── Members (portal API) ─────────────────────────────────────────────────────
const portal = express.Router({ mergeParams: true });
portal.use(express.json({ limit: '64kb' }), ready);

const hits = new Map();
function limited(req, max) {
  const key = `${req.ip}:${req.path}`;
  const now = Date.now();
  const e = hits.get(key);
  if (!e || now - e.at > 10 * 60_000) {
    hits.set(key, { at: now, n: 1 });
    if (hits.size > 50_000) hits.clear();
    return false;
  }
  e.n += 1;
  return e.n > max;
}

const bearer = (req) =>
  (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
const loadCommunity = wrap(async (req, res, next) => {
  const c = await svc.bySlug(req.params.slug);
  if (!c) return res.status(404).json({ error: 'Community not found' });
  req.community = c;
  req.member = await svc.memberFromSession(c.slug, bearer(req));
  return next();
});
const signedIn = (req, res, next) =>
  req.member ? next() : res.status(401).json({ error: 'Please sign in' });
const me = (req) => ({ member: req.member });

portal.use('/:slug', loadCommunity);
portal.get(
  '/:slug',
  wrap(async (req, res) => {
    const c = req.community;
    const names = c.level_names?.length ? c.level_names : DEFAULT_LEVEL_NAMES;
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM community_members WHERE community_id = $1 AND status = 'active'`,
      [c.id],
    );
    res.json({
      name: c.name,
      description: c.description,
      color: c.color,
      business: c.company_name,
      join_policy: c.join_policy,
      price: Number(c.price),
      currency: c.currency,
      members: rows[0].n,
      levels: LEVEL_POINTS.map((p, i) => ({
        level: i + 1,
        points: p,
        name: names[i] || `Level ${i + 1}`,
      })),
      spaces: req.member ? await svc.spaces(c.id) : [],
      me: req.member
        ? {
            id: req.member.id,
            name: req.member.name,
            email: req.member.email,
            bio: req.member.bio,
            role: req.member.role,
            points: req.member.points,
            ...levelFor(req.member.points),
          }
        : null,
    });
  }),
);
portal.post(
  '/:slug/join',
  wrap(async (req, res) => {
    if (limited(req, 30))
      return res
        .status(429)
        .json({ error: 'Too many requests. Try again later.' });
    res.json(await svc.requestAccess(req.params.slug, req.body));
  }),
);
portal.post(
  '/:slug/verify',
  wrap(async (req, res) => {
    if (limited(req, 20))
      return res
        .status(429)
        .json({ error: 'Too many requests. Try again later.' });
    res.json(await svc.verifyLogin(req.params.slug, req.body?.token));
  }),
);
portal.post(
  '/:slug/logout',
  wrap(async (req, res) => {
    await svc.signOut(bearer(req));
    res.json({ ok: true });
  }),
);
portal.patch(
  '/:slug/me',
  signedIn,
  wrap(async (req, res) => {
    const name = String(req.body?.name ?? req.member.name)
      .trim()
      .slice(0, 80);
    const bio = String(req.body?.bio ?? req.member.bio)
      .trim()
      .slice(0, 500);
    await pool.query(
      `UPDATE community_members SET name = $2, bio = $3 WHERE id = $1`,
      [req.member.id, name, bio],
    );
    res.json({ name, bio });
  }),
);
portal.get(
  '/:slug/feed',
  signedIn,
  wrap(async (req, res) =>
    res.json(await svc.feed(req.community.id, req.member.id, req.query)),
  ),
);
portal.post(
  '/:slug/posts',
  signedIn,
  wrap(async (req, res) => {
    if (limited(req, 30))
      return res.status(429).json({
        error: 'You are posting too fast. Try again in a few minutes.',
      });
    res
      .status(201)
      .json(await svc.createPost(req.community.id, me(req), req.body));
  }),
);
portal.delete(
  '/:slug/posts/:id',
  signedIn,
  wrap(async (req, res) => {
    if (!svc.isId(req.params.id))
      return res.status(404).json({ error: 'Not found' });
    await svc.remove(req.community.id, me(req), 'post', req.params.id);
    return res.json({ ok: true });
  }),
);
portal.get(
  '/:slug/posts/:id/comments',
  signedIn,
  wrap(async (req, res) => {
    if (!(await svc.postIn(req.community.id, req.params.id)))
      return res.status(404).json({ error: 'Post not found' });
    return res.json(await svc.comments(req.params.id, req.member.id));
  }),
);
portal.post(
  '/:slug/posts/:id/comments',
  signedIn,
  wrap(async (req, res) => {
    if (limited(req, 60))
      return res.status(429).json({ error: 'You are commenting too fast.' });
    res
      .status(201)
      .json(
        await svc.addComment(
          req.community.id,
          req.params.id,
          me(req),
          req.body,
        ),
      );
  }),
);
portal.delete(
  '/:slug/comments/:id',
  signedIn,
  wrap(async (req, res) => {
    if (!svc.isId(req.params.id))
      return res.status(404).json({ error: 'Not found' });
    await svc.remove(req.community.id, me(req), 'comment', req.params.id);
    return res.json({ ok: true });
  }),
);
portal.post(
  '/:slug/like',
  signedIn,
  wrap(async (req, res) =>
    res.json(
      await svc.toggleLike(
        req.community.id,
        req.member,
        req.body?.target,
        req.body?.id,
      ),
    ),
  ),
);
portal.get(
  '/:slug/leaderboard',
  signedIn,
  wrap(async (req, res) => res.json(await svc.leaderboard(req.community.id))),
);
portal.get(
  '/:slug/courses',
  signedIn,
  wrap(async (req, res) => {
    const lvl = levelFor(req.member.points).level;
    res.json(
      (await svc.courses(req.community.id, { memberId: req.member.id })).map(
        (c) => ({ ...c, locked: c.min_level > lvl && !svc.isMod(req.member) }),
      ),
    );
  }),
);
portal.get(
  '/:slug/courses/:id',
  signedIn,
  wrap(async (req, res) => {
    const c = await svc.courseTree(req.community.id, req.params.id, {
      memberId: req.member.id,
    });
    if (!c) return res.status(404).json({ error: 'Course not found' });
    if (
      c.min_level > levelFor(req.member.points).level &&
      !svc.isMod(req.member)
    )
      return res
        .status(403)
        .json({ error: `This course unlocks at level ${c.min_level}` });
    return res.json(c);
  }),
);
portal.get(
  '/:slug/lessons/:id',
  signedIn,
  wrap(async (req, res) => {
    const l = await svc.lesson(req.community.id, req.params.id);
    if (!l) return res.status(404).json({ error: 'Lesson not found' });
    if (
      l.min_level > levelFor(req.member.points).level &&
      !svc.isMod(req.member)
    )
      return res
        .status(403)
        .json({ error: `This course unlocks at level ${l.min_level}` });
    return res.json({
      id: l.id,
      title: l.title,
      body: l.body,
      embed: l.embed,
      resources: l.resources,
      course_id: l.course_id,
    });
  }),
);
portal.post(
  '/:slug/lessons/:id/progress',
  signedIn,
  wrap(async (req, res) => {
    const l = await svc.lesson(req.community.id, req.params.id);
    if (!l) return res.status(404).json({ error: 'Lesson not found' });
    if (
      l.min_level > levelFor(req.member.points).level &&
      !svc.isMod(req.member)
    )
      return res
        .status(403)
        .json({ error: `This course unlocks at level ${l.min_level}` });
    await svc.setProgress(req.member, l.id, req.body?.done !== false);
    return res.json({ ok: true });
  }),
);

module.exports = { router, portal };
