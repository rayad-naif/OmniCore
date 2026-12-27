'use strict';

/**
 * calendars/routes.js
 *
 * /api/calendars (signed in, permission "calendars")
 *   GET  /team · GET|PUT /my-hours · GET|PUT /hours/:agentId (admins)
 *   GET  / · POST / · GET|PATCH|DELETE /:id        (changes: admins and supervisors)
 *   GET  /:id/slots?from&to
 *   GET  /appointments?from&to&calendarId&agentId&status · POST /appointments
 *   PATCH /appointments/:id {status, notes, start, force}
 *
 * /api/book (public)
 *   GET  /:slug · GET /:slug/slots?from&to · POST /:slug
 *   GET  /manage/:token · POST /manage/:token/cancel · POST /manage/:token/reschedule
 *   GET  /manage/:token/slots?from&to
 *
 * /book/:slug and /book/manage/:token — the booking pages (page.js)
 */

const express = require('express');
const {
  requireAuth,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const { publicAppUrl } = require('../lib/env');
const { ensureSchema } = require('./schema');
const svc = require('./service');
const t = require('./time');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message })
      : next(err),
  );
const T = (req) => req.agent.tenantId;
const ready = wrap(async (_req, _res, next) => {
  await ensureSchema();
  next();
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 24 * 60 * 60_000;

function range(req, maxDays = 62) {
  const from = req.query.from ? new Date(req.query.from) : new Date();
  let to = req.query.to
    ? new Date(req.query.to)
    : new Date(from.getTime() + 7 * DAY);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()))
    throw svc.httpError(400, 'Invalid dates');
  if (to - from > maxDays * DAY) to = new Date(from.getTime() + maxDays * DAY);
  return { from, to };
}

// ── Signed in ────────────────────────────────────────────────────────────────
const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  requirePermissionByMethod('calendars'),
  ready,
);
router.param('id', (_req, res, next, id) =>
  UUID.test(id) ? next() : res.status(404).json({ error: 'Not found' }),
);
const managers = (req, res, next) =>
  ['admin', 'supervisor'].includes(req.agent.role) ||
  req.agent.workspaceOverride
    ? next()
    : res
        .status(403)
        .json({ error: 'Only admins and supervisors can change calendars.' });

router.get(
  '/team',
  wrap(async (req, res) => {
    const team = await svc.teamMembers(T(req));
    res.json(
      await Promise.all(
        team.map(async (m) => ({ ...m, hours: await svc.staffHours(m.id) })),
      ),
    );
  }),
);
router.get('/timezones', (_req, res) =>
  res.json(Intl.supportedValuesOf('timeZone')),
);
router.get(
  '/my-hours',
  wrap(async (req, res) =>
    res.json(await svc.staffHours(req.agent.id || req.agent.sub)),
  ),
);
router.put(
  '/my-hours',
  wrap(async (req, res) =>
    res.json(
      await svc.saveStaffHours(T(req), req.agent.id || req.agent.sub, req.body),
    ),
  ),
);
router.put(
  '/hours/:agentId',
  managers,
  wrap(async (req, res) => {
    const team = await svc.teamMembers(T(req));
    if (!team.some((m) => m.id === req.params.agentId))
      return res.status(404).json({ error: 'Team member not found' });
    return res.json(
      await svc.saveStaffHours(T(req), req.params.agentId, req.body),
    );
  }),
);

router.get(
  '/appointments',
  wrap(async (req, res) =>
    res.json(await svc.listAppointments(T(req), req.query)),
  ),
);
router.post(
  '/appointments',
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await svc.createAppointment(T(req), req.body, req.agent.email)),
  ),
);
router.patch(
  '/appointments/:id',
  wrap(async (req, res) =>
    res.json(
      await svc.updateAppointment(
        T(req),
        req.params.id,
        req.body,
        req.agent.email,
      ),
    ),
  ),
);

const withUrl = (req, c) =>
  c && { ...c, booking_url: `${publicAppUrl(req)}/book/${c.slug}` };
router.get(
  '/',
  wrap(async (req, res) =>
    res.json((await svc.listCalendars(T(req))).map((c) => withUrl(req, c))),
  ),
);
router.post(
  '/',
  managers,
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        withUrl(
          req,
          await svc.createCalendar(
            T(req),
            req.body,
            req.agent.id || req.agent.sub,
          ),
        ),
      ),
  ),
);
router.get(
  '/:id',
  wrap(async (req, res) => {
    const c = await svc.getCalendar(T(req), req.params.id);
    return c
      ? res.json(withUrl(req, c))
      : res.status(404).json({ error: 'Calendar not found' });
  }),
);
router.patch(
  '/:id',
  managers,
  wrap(async (req, res) =>
    res.json(
      withUrl(req, await svc.updateCalendar(T(req), req.params.id, req.body)),
    ),
  ),
);
router.delete(
  '/:id',
  managers,
  wrap(async (req, res) => {
    await svc.deleteCalendar(T(req), req.params.id);
    res.json({ ok: true });
  }),
);
router.get(
  '/:id/slots',
  wrap(async (req, res) => {
    const c = await svc.getCalendar(T(req), req.params.id);
    if (!c) return res.status(404).json({ error: 'Calendar not found' });
    const { from, to } = range(req);
    return res.json({ slots: (await svc.calendarSlots(c, from, to)).slots });
  }),
);

// ── Public booking API ───────────────────────────────────────────────────────
const publicRouter = express.Router();
publicRouter.use(express.json({ limit: '32kb' }), ready);

// A small per-IP limit on bookings and changes, to stop floods.
const hits = new Map();
function limited(req, max = 20) {
  const key = req.ip || 'x';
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

publicRouter.get(
  '/manage/:token',
  wrap(async (req, res) => {
    const a = await svc.appointmentByToken(req.params.token);
    if (!a) return res.status(404).json({ error: 'Booking not found' });
    return res.json({
      calendar: a.calendar_name || a.title,
      business: a.company_name || '',
      color: a.color || '#b8892f',
      guest_name: a.guest_name,
      starts_at: a.starts_at,
      ends_at: a.ends_at,
      status: a.status,
      location: a.location,
      can_change:
        ['pending', 'confirmed'].includes(a.status) &&
        new Date(a.starts_at) > new Date(),
      slug: a.slug,
    });
  }),
);
publicRouter.get(
  '/manage/:token/slots',
  wrap(async (req, res) => {
    const a = await svc.appointmentByToken(req.params.token);
    if (!a || !a.calendar_id)
      return res.status(404).json({ error: 'Booking not found' });
    const cal = await svc.getCalendar(a.tenant_id, a.calendar_id);
    if (!cal) return res.status(404).json({ error: 'Booking not found' });
    const { from, to } = range(req);
    const { byAgent } = await svc.calendarSlots(cal, from, to, {
      exceptAppointmentId: a.id,
    });
    return res.json({
      slots: [...byAgent.entries()]
        .filter(([, agents]) => agents.includes(a.agent_id))
        .map(([s]) => s)
        .sort(),
    });
  }),
);
publicRouter.post(
  '/manage/:token/cancel',
  wrap(async (req, res) => {
    if (limited(req))
      return res
        .status(429)
        .json({ error: 'Too many requests. Try again later.' });
    await svc.guestCancel(req.params.token, req.body?.reason);
    return res.json({ ok: true });
  }),
);
publicRouter.post(
  '/manage/:token/reschedule',
  wrap(async (req, res) => {
    if (limited(req))
      return res
        .status(429)
        .json({ error: 'Too many requests. Try again later.' });
    const a = await svc.appointmentByToken(req.params.token);
    if (!a) return res.status(404).json({ error: 'Booking not found' });
    const moved = await svc.reschedule(a, req.body?.start);
    return res.json({ starts_at: moved.starts_at, ends_at: moved.ends_at });
  }),
);

publicRouter.get(
  '/:slug',
  wrap(async (req, res) => {
    const c = await svc.publicCalendar(req.params.slug);
    return c
      ? res.json(svc.publicView(c))
      : res.status(404).json({ error: 'This booking page is not available' });
  }),
);
publicRouter.get(
  '/:slug/slots',
  wrap(async (req, res) => {
    const c = await svc.publicCalendar(req.params.slug);
    if (!c)
      return res
        .status(404)
        .json({ error: 'This booking page is not available' });
    const { from, to } = range(req);
    return res.json({ slots: (await svc.calendarSlots(c, from, to)).slots });
  }),
);
publicRouter.post(
  '/:slug',
  wrap(async (req, res) => {
    if (limited(req, 10))
      return res
        .status(429)
        .json({ error: 'Too many bookings. Try again later.' });
    const a = await svc.bookPublic(req.params.slug, req.body || {});
    return res.status(201).json({
      starts_at: a.starts_at,
      ends_at: a.ends_at,
      status: a.status,
      location: /^https?:\/\//.test(a.location)
        ? 'Link in your confirmation email'
        : a.location,
      manage_url: svc.manageUrl(a),
    });
  }),
);

module.exports = { router, publicRouter, isValidZone: t.isValidZone };
