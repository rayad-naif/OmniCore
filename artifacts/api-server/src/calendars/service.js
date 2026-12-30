'use strict';

/**
 * calendars/service.js — calendars, availability, bookings and their emails.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const { publicAppUrl } = require('../lib/env');
const logger = require('../utils/logger');
const email = require('../services/email.service');
const t = require('./time');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const MIN = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Staff hours ──────────────────────────────────────────────────────────────
async function staffHours(agentId) {
  const { rows } = await pool.query(
    `SELECT timezone, hours, overrides, meeting_link FROM calendar_staff_hours WHERE agent_id = $1`,
    [agentId],
  );
  const r = rows[0];
  return {
    timezone: r?.timezone || 'UTC',
    hours:
      r && Object.keys(r.hours || {}).length
        ? t.cleanHours(r.hours)
        : t.DEFAULT_HOURS,
    overrides: r?.overrides || {},
    meeting_link: r?.meeting_link || '',
    configured: Boolean(r),
  };
}

function cleanOverrides(o = {}) {
  const out = {};
  for (const [date, ranges] of Object.entries(o || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    out[date] = t.cleanHours({ mon: ranges }).mon;
  }
  return out;
}

async function saveStaffHours(tenantId, agentId, body = {}) {
  const tz = String(body.timezone || 'UTC');
  if (!t.isValidZone(tz)) throw httpError(400, 'Unknown time zone');
  const link = String(body.meeting_link || '').trim();
  if (link && !/^https:\/\//i.test(link))
    throw httpError(400, 'Meeting link must start with https://');
  await pool.query(
    `INSERT INTO calendar_staff_hours (agent_id, tenant_id, timezone, hours, overrides, meeting_link)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (agent_id) DO UPDATE SET timezone = $3, hours = $4, overrides = $5,
       meeting_link = $6, updated_at = NOW()`,
    [
      agentId,
      tenantId,
      tz,
      JSON.stringify(t.cleanHours(body.hours)),
      JSON.stringify(cleanOverrides(body.overrides)),
      link,
    ],
  );
  return staffHours(agentId);
}

async function teamMembers(tenantId) {
  const { rows } = await pool.query(
    `SELECT id, name, email, role FROM agents WHERE tenant_id = $1 AND is_active = true ORDER BY name`,
    [tenantId],
  );
  return rows;
}

// ── Calendars ────────────────────────────────────────────────────────────────
const LOCATION_TYPES = ['staff_link', 'in_person', 'phone', 'custom_link'];

function slugify(s) {
  return (
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'meeting'
  );
}

function intIn(v, min, max, dflt) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

function cleanQuestions(q) {
  if (!Array.isArray(q)) return [];
  return q
    .slice(0, 10)
    .map((x, i) => ({
      id: String(x.id || `q${i + 1}`).slice(0, 20),
      label: String(x.label || '')
        .trim()
        .slice(0, 200),
      required: Boolean(x.required),
      multiline: Boolean(x.multiline),
    }))
    .filter((x) => x.label);
}

function cleanReminders(r) {
  if (!Array.isArray(r)) return undefined;
  return r.slice(0, 5).map((x) => ({
    minutes: intIn(x.minutes, 5, 10080, 60),
    channel: x.channel === 'sms' ? 'sms' : 'email',
  }));
}

function cleanCalendar(body = {}) {
  const c = {};
  if (body.name !== undefined) {
    c.name = String(body.name).trim().slice(0, 120);
    if (!c.name) throw httpError(400, 'Name is required');
  }
  if (body.description !== undefined)
    c.description = String(body.description).slice(0, 2000);
  if (body.color !== undefined && /^#[0-9a-f]{6}$/i.test(body.color))
    c.color = body.color;
  if (body.duration_min !== undefined)
    c.duration_min = intIn(body.duration_min, 5, 480, 30);
  if (body.interval_min !== undefined)
    c.interval_min = intIn(body.interval_min, 5, 480, 30);
  for (const k of ['buffer_before_min', 'buffer_after_min'])
    if (body[k] !== undefined) c[k] = intIn(body[k], 0, 240, 0);
  if (body.min_notice_min !== undefined)
    c.min_notice_min = intIn(body.min_notice_min, 0, 43200, 120);
  if (body.max_days_ahead !== undefined)
    c.max_days_ahead = intIn(body.max_days_ahead, 1, 365, 60);
  if (body.assignment !== undefined)
    c.assignment = body.assignment === 'single' ? 'single' : 'round_robin';
  if (body.location_type !== undefined) {
    if (!LOCATION_TYPES.includes(body.location_type))
      throw httpError(400, 'Unknown location type');
    c.location_type = body.location_type;
  }
  if (body.location_value !== undefined)
    c.location_value = String(body.location_value).slice(0, 500);
  if (body.questions !== undefined)
    c.questions = cleanQuestions(body.questions);
  if (body.require_phone !== undefined)
    c.require_phone = Boolean(body.require_phone);
  if (body.auto_confirm !== undefined)
    c.auto_confirm = Boolean(body.auto_confirm);
  const rem = cleanReminders(body.reminders);
  if (rem) c.reminders = rem;
  if (body.active !== undefined) c.active = Boolean(body.active);
  if (body.brand_id !== undefined)
    c.brand_id = UUID.test(body.brand_id || '') ? body.brand_id : null;
  return c;
}

async function uniqueSlug(base, exceptId = null) {
  let slug = slugify(base);
  for (let i = 0; i < 20; i++) {
    const candidate =
      i === 0 ? slug : `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    const { rows } = await pool.query(
      `SELECT 1 FROM calendars WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)`,
      [candidate, exceptId],
    );
    if (!rows.length) return candidate;
  }
  return `${slug}-${crypto.randomBytes(4).toString('hex')}`;
}

async function setMembers(tenantId, calendarId, agentIds) {
  if (!Array.isArray(agentIds)) return;
  const ids = agentIds.filter((x) => UUID.test(x)).slice(0, 50);
  const { rows } = await pool.query(
    `SELECT id FROM agents WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, ids],
  );
  await pool.query(`DELETE FROM calendar_members WHERE calendar_id = $1`, [
    calendarId,
  ]);
  if (rows.length)
    await pool.query(
      `INSERT INTO calendar_members (calendar_id, agent_id)
       SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
      [calendarId, rows.map((r) => r.id)],
    );
}

async function listCalendars(tenantId) {
  const { rows } = await pool.query(
    `SELECT c.*, COALESCE(array_agg(m.agent_id) FILTER (WHERE m.agent_id IS NOT NULL), '{}') AS member_ids
       FROM calendars c LEFT JOIN calendar_members m ON m.calendar_id = c.id
      WHERE c.tenant_id = $1 GROUP BY c.id ORDER BY c.created_at`,
    [tenantId],
  );
  return rows;
}

async function getCalendar(tenantId, id) {
  if (!UUID.test(id || '')) return null;
  const { rows } = await pool.query(
    `SELECT c.*, COALESCE(array_agg(m.agent_id) FILTER (WHERE m.agent_id IS NOT NULL), '{}') AS member_ids
       FROM calendars c LEFT JOIN calendar_members m ON m.calendar_id = c.id
      WHERE c.tenant_id = $1 AND c.id = $2 GROUP BY c.id`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function createCalendar(tenantId, body, agentId) {
  const c = cleanCalendar({ name: 'Meeting', ...body });
  const slug = await uniqueSlug(body.slug || c.name);
  const keys = Object.keys(c);
  const { rows } = await pool.query(
    `INSERT INTO calendars (tenant_id, slug, ${keys.join(', ')})
     VALUES ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
    [
      tenantId,
      slug,
      ...keys.map((k) =>
        ['questions', 'reminders'].includes(k) ? JSON.stringify(c[k]) : c[k],
      ),
    ],
  );
  await setMembers(tenantId, rows[0].id, body.member_ids || [agentId]);
  return getCalendar(tenantId, rows[0].id);
}

async function updateCalendar(tenantId, id, body) {
  const cur = await getCalendar(tenantId, id);
  if (!cur) throw httpError(404, 'Calendar not found');
  const c = cleanCalendar(body);
  if (body.slug !== undefined && slugify(body.slug) !== cur.slug)
    c.slug = await uniqueSlug(body.slug, id);
  const keys = Object.keys(c);
  if (keys.length)
    await pool.query(
      `UPDATE calendars SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = NOW()
       WHERE tenant_id = $1 AND id = $2`,
      [
        tenantId,
        id,
        ...keys.map((k) =>
          ['questions', 'reminders'].includes(k) ? JSON.stringify(c[k]) : c[k],
        ),
      ],
    );
  if (body.member_ids !== undefined)
    await setMembers(tenantId, id, body.member_ids);
  return getCalendar(tenantId, id);
}

async function deleteCalendar(tenantId, id) {
  const { rowCount } = await pool.query(
    `DELETE FROM calendars WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'Calendar not found');
}

// ── Availability ─────────────────────────────────────────────────────────────
async function busyFor(agentIds, from, to, exceptAppointmentId = null) {
  if (!agentIds.length) return new Map();
  const { rows } = await pool.query(
    `SELECT agent_id, starts_at, ends_at FROM appointments
      WHERE agent_id = ANY($1::uuid[]) AND status IN ('pending','confirmed')
        AND starts_at < $3 AND ends_at > $2 AND ($4::uuid IS NULL OR id <> $4)`,
    [agentIds, from, to, exceptAppointmentId],
  );
  const m = new Map(agentIds.map((id) => [id, []]));
  for (const r of rows)
    m.get(r.agent_id)?.push({ start: r.starts_at, end: r.ends_at });
  return m;
}

/**
 * Free slots for a calendar. Returns { slots: [iso], byAgent: Map(iso → [agentIds]) }.
 */
async function calendarSlots(
  cal,
  from,
  to,
  { exceptAppointmentId = null, now = new Date() } = {},
) {
  const members = cal.member_ids || [];
  const pad =
    (cal.buffer_before_min + cal.buffer_after_min + cal.duration_min) * MIN;
  const busy = await busyFor(
    members,
    new Date(from.getTime() - pad),
    new Date(to.getTime() + pad),
    exceptAppointmentId,
  );
  const byAgent = new Map();
  for (const agentId of members) {
    const h = await staffHours(agentId);
    const slots = t.freeSlots({
      tz: h.timezone,
      hours: h.hours,
      overrides: h.overrides,
      durationMin: cal.duration_min,
      intervalMin: cal.interval_min,
      bufferBeforeMin: cal.buffer_before_min,
      bufferAfterMin: cal.buffer_after_min,
      minNoticeMin: cal.min_notice_min,
      maxDaysAhead: cal.max_days_ahead,
      busy: busy.get(agentId) || [],
      from,
      to,
      now,
    });
    for (const s of slots) {
      if (!byAgent.has(s)) byAgent.set(s, []);
      byAgent.get(s).push(agentId);
    }
    if (cal.assignment === 'single') break; // only the first member takes bookings
  }
  return { slots: [...byAgent.keys()].sort(), byAgent };
}

/** Among agents free at a slot, the one with the fewest upcoming bookings. */
async function pickAgent(candidates) {
  if (candidates.length <= 1) return candidates[0] || null;
  const { rows } = await pool.query(
    `SELECT agent_id, count(*)::int AS n FROM appointments
      WHERE agent_id = ANY($1::uuid[]) AND status IN ('pending','confirmed')
        AND starts_at > NOW() AND starts_at < NOW() + interval '30 days'
      GROUP BY agent_id`,
    [candidates],
  );
  const load = new Map(rows.map((r) => [r.agent_id, r.n]));
  const sorted = [...candidates].sort(
    (a, b) => (load.get(a) || 0) - (load.get(b) || 0) || Math.random() - 0.5,
  );
  return sorted[0];
}

// ── Public calendar ──────────────────────────────────────────────────────────
async function publicCalendar(slug) {
  const { rows } = await pool.query(
    `SELECT c.*, t.company_name,
            COALESCE(array_agg(m.agent_id) FILTER (WHERE m.agent_id IS NOT NULL), '{}') AS member_ids
       FROM calendars c JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN calendar_members m ON m.calendar_id = c.id
      WHERE c.slug = $1 AND c.active = true GROUP BY c.id, t.company_name`,
    [String(slug || '').toLowerCase()],
  );
  return rows[0] || null;
}

function locationLabel(cal) {
  return {
    staff_link: 'Video call (link in your confirmation)',
    in_person: cal.location_value || 'In person',
    phone: 'Phone call (we will call you)',
    custom_link: 'Online meeting (link in your confirmation)',
  }[cal.location_type];
}

function publicView(cal) {
  return {
    name: cal.name,
    description: cal.description,
    business: cal.company_name || '',
    color: cal.color,
    duration_min: cal.duration_min,
    location: locationLabel(cal),
    questions: cal.questions || [],
    require_phone: cal.require_phone,
    max_days_ahead: cal.max_days_ahead,
  };
}

// ── Contacts ─────────────────────────────────────────────────────────────────
async function upsertContact(
  client,
  tenantId,
  brandId,
  { name, email: mail, phone },
) {
  const lower = mail ? mail.toLowerCase() : null;
  const { rows } = await client.query(
    `SELECT id FROM visitors WHERE tenant_id = $1
       AND (($2::text IS NOT NULL AND lower(email) = $2) OR ($3::text IS NOT NULL AND phone = $3))
     ORDER BY ($2::text IS NOT NULL AND lower(email) = $2) DESC LIMIT 1`,
    [tenantId, lower, phone || null],
  );
  if (rows.length) {
    await client.query(
      `UPDATE visitors SET display_name = COALESCE(NULLIF($2,''), display_name),
         email = COALESCE($3, email), phone = COALESCE(NULLIF($4,''), phone), last_seen_at = NOW()
       WHERE id = $1`,
      [rows[0].id, name, lower, phone],
    );
    return rows[0].id;
  }
  let brand = brandId;
  if (!brand) {
    const b = await client.query(
      `SELECT id FROM brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
    brand = b.rows[0]?.id;
  }
  if (!brand) return null;
  const { rows: ins } = await client.query(
    `INSERT INTO visitors (tenant_id, brand_id, session_token, email, display_name, phone, source)
     VALUES ($1,$2,$3,$4,$5,$6,'booking') RETURNING id`,
    [
      tenantId,
      brand,
      `booking_${crypto.randomUUID()}`,
      lower,
      name || null,
      phone || null,
    ],
  );
  return ins[0].id;
}

// ── Booking ──────────────────────────────────────────────────────────────────
function cleanGuest(cal, body = {}) {
  const name = String(body.name || '')
    .trim()
    .slice(0, 120);
  const mail = String(body.email || '')
    .trim()
    .slice(0, 200);
  const phone = String(body.phone || '')
    .trim()
    .slice(0, 40);
  if (!name) throw httpError(400, 'Please enter your name');
  if (!EMAIL.test(mail))
    throw httpError(400, 'Please enter a valid email address');
  if (cal.require_phone && phone.replace(/\D/g, '').length < 7)
    throw httpError(400, 'Please enter your phone number');
  const answers = {};
  for (const q of cal.questions || []) {
    const v = String(body.answers?.[q.id] ?? '')
      .trim()
      .slice(0, 2000);
    if (q.required && !v) throw httpError(400, `Please answer: ${q.label}`);
    if (v) answers[q.id] = v;
  }
  const tz = t.isValidZone(body.timezone) ? body.timezone : '';
  return { name, email: mail, phone, answers, timezone: tz };
}

async function locationFor(cal, agentId, phone) {
  if (cal.location_type === 'in_person') return cal.location_value;
  if (cal.location_type === 'custom_link') return cal.location_value;
  if (cal.location_type === 'phone')
    return phone ? `Phone: ${phone}` : 'Phone call';
  const h = await staffHours(agentId);
  return h.meeting_link || '';
}

async function reminderRows(client, appt, cal) {
  await client.query(
    `DELETE FROM appointment_reminders WHERE appointment_id = $1 AND status = 'pending'`,
    [appt.id],
  );
  for (const r of cal?.reminders || []) {
    const at = new Date(new Date(appt.starts_at).getTime() - r.minutes * MIN);
    if (at.getTime() <= Date.now()) continue;
    await client.query(
      `INSERT INTO appointment_reminders (appointment_id, channel, send_at) VALUES ($1,$2,$3)`,
      [appt.id, r.channel, at],
    );
  }
}

/** Locks the staff member, re-checks the time is free, and inserts the booking. */
async function insertBooking({
  cal,
  agentId,
  start,
  guest,
  source,
  createdBy,
  force = false,
  notes = '',
  visitorId: knownVisitorId = null,
}) {
  const end = new Date(start.getTime() + cal.duration_min * MIN);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `appt:${agentId}`,
    ]);
    if (!force) {
      const { rows: clash } = await client.query(
        `SELECT 1 FROM appointments WHERE agent_id = $1 AND status IN ('pending','confirmed')
           AND starts_at < $3 AND ends_at > $2 LIMIT 1`,
        [
          agentId,
          new Date(start.getTime() - cal.buffer_after_min * MIN),
          new Date(end.getTime() + cal.buffer_before_min * MIN),
        ],
      );
      if (clash.length)
        throw httpError(409, 'That time was just taken. Please pick another.');
    }
    const visitorId =
      knownVisitorId ||
      (await upsertContact(client, cal.tenant_id, cal.brand_id, guest));
    const location = await locationFor(cal, agentId, guest.phone);
    const { rows } = await client.query(
      `INSERT INTO appointments (tenant_id, calendar_id, agent_id, visitor_id, title, guest_name,
         guest_email, guest_phone, guest_timezone, starts_at, ends_at, status, location, answers,
         source, guest_token, created_by, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [
        cal.tenant_id,
        cal.id,
        agentId,
        visitorId,
        `${cal.name} with ${guest.name}`.slice(0, 200),
        guest.name,
        guest.email,
        guest.phone,
        guest.timezone,
        start,
        end,
        cal.auto_confirm || source === 'staff' ? 'confirmed' : 'pending',
        location,
        JSON.stringify(guest.answers || {}),
        source,
        crypto.randomBytes(24).toString('base64url'),
        createdBy || null,
        notes,
      ],
    );
    await reminderRows(client, rows[0], cal);
    await client.query('COMMIT');
    require('../lib/events').emit(cal.tenant_id, 'appointment.booked', {
      appointment_id: rows[0].id,
      calendar_id: rows[0].calendar_id,
      visitor_id: rows[0].visitor_id,
    });
    return rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** A guest books a time on a public calendar. */
async function bookPublic(slug, body) {
  const cal = await publicCalendar(slug);
  if (!cal) throw httpError(404, 'This booking page is not available');
  const guest = cleanGuest(cal, body);
  const start = new Date(body.start);
  if (Number.isNaN(start.getTime())) throw httpError(400, 'Pick a time');
  const { byAgent } = await calendarSlots(
    cal,
    new Date(start.getTime() - MIN),
    new Date(start.getTime() + MIN),
  );
  const candidates = byAgent.get(start.toISOString()) || [];
  if (!candidates.length)
    throw httpError(
      409,
      'That time is no longer available. Please pick another.',
    );
  const agentId = await pickAgent(candidates);
  const appt = await insertBooking({
    cal,
    agentId,
    start,
    guest,
    source: 'booking_page',
  });
  notify(appt, 'booked').catch((err) =>
    logger.warn({ err: err.message }, 'appointment_email_failed'),
  );
  return appt;
}

/**
 * The AI phone agent books for a caller. Like a public booking the time must
 * be open, but callers rarely spell out an email address, so it is optional.
 */
async function bookByPhone(tenantId, body) {
  const cal = await getCalendar(tenantId, body.calendar_id);
  if (!cal || !cal.active)
    throw httpError(400, 'The booking calendar is not available');
  const start = new Date(body.start);
  if (Number.isNaN(start.getTime())) throw httpError(400, 'Pick a time');
  const { byAgent } = await calendarSlots(
    cal,
    new Date(start.getTime() - MIN),
    new Date(start.getTime() + MIN),
  );
  const candidates = byAgent.get(start.toISOString()) || [];
  if (!candidates.length)
    throw httpError(409, 'That time is no longer available');
  const mail = String(body.email || '').trim();
  const appt = await insertBooking({
    cal,
    agentId: await pickAgent(candidates),
    start,
    guest: {
      name: String(body.name || 'Caller').slice(0, 120),
      email: EMAIL.test(mail) ? mail : '',
      phone: String(body.phone || '').slice(0, 40),
      timezone: t.isValidZone(body.timezone) ? body.timezone : '',
      answers: {},
    },
    source: 'ai_call',
    notes: String(body.notes || '').slice(0, 5000),
    visitorId: body.visitor_id || null,
  });
  notify(appt, 'booked').catch((err) =>
    logger.warn({ err: err.message }, 'appointment_email_failed'),
  );
  return appt;
}

/** Staff add an appointment by hand. Conflicts are refused unless force. */
async function createAppointment(tenantId, body, by) {
  const cal = await getCalendar(tenantId, body.calendar_id);
  if (!cal) throw httpError(400, 'Choose a calendar');
  const agentId = UUID.test(body.agent_id || '')
    ? body.agent_id
    : cal.member_ids[0];
  const { rows: a } = await pool.query(
    `SELECT 1 FROM agents WHERE id = $1 AND tenant_id = $2`,
    [agentId, tenantId],
  );
  if (!a.length) throw httpError(400, 'Choose who the meeting is with');
  const start = new Date(body.start);
  if (Number.isNaN(start.getTime()))
    throw httpError(400, 'Pick a date and time');
  const guest = cleanGuest(
    { ...cal, require_phone: false, questions: [] },
    body,
  );
  const appt = await insertBooking({
    cal: body.duration_min
      ? {
          ...cal,
          duration_min: intIn(body.duration_min, 5, 600, cal.duration_min),
        }
      : cal,
    agentId,
    start,
    guest,
    source: 'staff',
    createdBy: by,
    force: Boolean(body.force),
    notes: String(body.notes || '').slice(0, 5000),
  });
  if (body.notify_guest !== false)
    notify(appt, 'booked').catch((err) =>
      logger.warn({ err: err.message }, 'appointment_email_failed'),
    );
  return appt;
}

async function listAppointments(
  tenantId,
  { from, to, calendarId, agentId, status } = {},
) {
  const params = [tenantId];
  const where = ['a.tenant_id = $1'];
  const f = new Date(from || Date.now() - 7 * 24 * 60 * MIN);
  const tt = new Date(to || Date.now() + 60 * 24 * 60 * MIN);
  params.push(f, tt);
  where.push('a.starts_at < $3 AND a.ends_at > $2');
  if (UUID.test(calendarId || '')) {
    params.push(calendarId);
    where.push(`a.calendar_id = $${params.length}`);
  }
  if (UUID.test(agentId || '')) {
    params.push(agentId);
    where.push(`a.agent_id = $${params.length}`);
  }
  if (
    ['pending', 'confirmed', 'cancelled', 'completed', 'no_show'].includes(
      status,
    )
  ) {
    params.push(status);
    where.push(`a.status = $${params.length}`);
  }
  const { rows } = await pool.query(
    `SELECT a.id, a.calendar_id, a.agent_id, a.visitor_id, a.title, a.guest_name, a.guest_email,
            a.guest_phone, a.guest_timezone, a.starts_at, a.ends_at, a.status, a.location, a.notes,
            a.answers, a.source, a.cancel_reason, a.created_at,
            c.name AS calendar_name, c.color, c.questions, g.name AS agent_name
       FROM appointments a LEFT JOIN calendars c ON c.id = a.calendar_id
       LEFT JOIN agents g ON g.id = a.agent_id
      WHERE ${where.join(' AND ')} ORDER BY a.starts_at LIMIT 2000`,
    params,
  );
  return rows;
}

async function appointmentById(tenantId, id) {
  if (!UUID.test(id || '')) return null;
  const { rows } = await pool.query(
    `SELECT * FROM appointments WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function appointmentByToken(token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token || '')) return null;
  const { rows } = await pool.query(
    `SELECT a.*, c.name AS calendar_name, c.slug, c.duration_min, c.color, t.company_name
       FROM appointments a LEFT JOIN calendars c ON c.id = a.calendar_id
       JOIN tenants t ON t.id = a.tenant_id WHERE a.guest_token = $1`,
    [token],
  );
  return rows[0] || null;
}

async function setStatus(appt, status, reason = null) {
  const { rows } = await pool.query(
    `UPDATE appointments SET status = $2, cancel_reason = COALESCE($3, cancel_reason),
       sequence = sequence + 1, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [appt.id, status, reason],
  );
  if (status === 'cancelled')
    await pool.query(
      `UPDATE appointment_reminders SET status = 'skipped' WHERE appointment_id = $1 AND status = 'pending'`,
      [appt.id],
    );
  return rows[0];
}

async function updateAppointment(tenantId, id, body, by) {
  const appt = await appointmentById(tenantId, id);
  if (!appt) throw httpError(404, 'Appointment not found');
  if (body.status && body.status !== appt.status) {
    if (
      !['pending', 'confirmed', 'cancelled', 'completed', 'no_show'].includes(
        body.status,
      )
    )
      throw httpError(400, 'Unknown status');
    const next = await setStatus(appt, body.status, body.cancel_reason || null);
    if (body.status === 'cancelled' && body.notify_guest !== false)
      notify(next, 'cancelled').catch(() => {});
    if (body.status === 'confirmed' && appt.status === 'pending')
      notify(next, 'confirmed').catch(() => {});
  }
  if (body.notes !== undefined)
    await pool.query(
      `UPDATE appointments SET notes = $2, updated_at = NOW() WHERE id = $1`,
      [id, String(body.notes).slice(0, 5000)],
    );
  if (body.start)
    await reschedule(appt, body.start, {
      staff: by,
      force: Boolean(body.force),
    });
  return appointmentById(tenantId, id);
}

/** Moves a booking. Guests may only pick a free slot; staff may force. */
async function reschedule(
  appt,
  startIso,
  { staff = null, force = false } = {},
) {
  if (!['pending', 'confirmed'].includes(appt.status))
    throw httpError(409, 'Only upcoming appointments can be moved');
  const cal = appt.calendar_id
    ? await getCalendar(appt.tenant_id, appt.calendar_id)
    : null;
  if (!cal)
    throw httpError(409, 'The calendar for this appointment was deleted');
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) throw httpError(400, 'Pick a time');
  const durationMs = new Date(appt.ends_at) - new Date(appt.starts_at);
  if (!staff) {
    const { byAgent } = await calendarSlots(
      cal,
      new Date(start.getTime() - MIN),
      new Date(start.getTime() + MIN),
      {
        exceptAppointmentId: appt.id,
      },
    );
    if (!(byAgent.get(start.toISOString()) || []).includes(appt.agent_id))
      throw httpError(409, 'That time is not available. Please pick another.');
  }
  const end = new Date(start.getTime() + durationMs);
  const client = await pool.connect();
  let moved;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `appt:${appt.agent_id}`,
    ]);
    if (!force) {
      const { rows: clash } = await client.query(
        `SELECT 1 FROM appointments WHERE agent_id = $1 AND id <> $4 AND status IN ('pending','confirmed')
           AND starts_at < $3 AND ends_at > $2 LIMIT 1`,
        [appt.agent_id, start, end, appt.id],
      );
      if (clash.length)
        throw httpError(409, 'That time overlaps another appointment');
    }
    ({
      rows: [moved],
    } = await client.query(
      `UPDATE appointments SET starts_at = $2, ends_at = $3, sequence = sequence + 1, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [appt.id, start, end],
    ));
    await reminderRows(client, moved, cal);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  notify(moved, 'rescheduled').catch(() => {});
  return moved;
}

async function guestCancel(token, reason) {
  const appt = await appointmentByToken(token);
  if (!appt) throw httpError(404, 'Booking not found');
  if (!['pending', 'confirmed'].includes(appt.status))
    throw httpError(409, 'This booking is already cancelled or over');
  if (new Date(appt.starts_at) < new Date())
    throw httpError(409, 'This meeting has already started');
  const next = await setStatus(
    appt,
    'cancelled',
    String(reason || '').slice(0, 500) || 'Cancelled by guest',
  );
  notify(next, 'cancelled').catch(() => {});
  return next;
}

// ── Emails ───────────────────────────────────────────────────────────────────
async function smtpFor(tenantId) {
  return (
    (await email.getTenantSmtpConfig(tenantId).catch(() => null)) ||
    (await email.getPlatformSmtpConfig().catch(() => null))
  );
}

function fmtWhen(date, tz) {
  const zone = t.isValidZone(tz) ? tz : 'UTC';
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(date))} (${zone})`;
}

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function manageUrl(appt) {
  return `${publicAppUrl() || ''}/book/manage/${appt.guest_token}`;
}

/** Sends the guest and the staff member an email (with an .ics invite). */
async function notify(appt, kind) {
  const cfg = await smtpFor(appt.tenant_id);
  if (!cfg) return;
  const { rows } = await pool.query(
    `SELECT t.company_name, c.name AS calendar_name, g.name AS agent_name, g.email AS agent_email,
            h.timezone AS agent_tz
       FROM tenants t LEFT JOIN calendars c ON c.id = $2 LEFT JOIN agents g ON g.id = $3
       LEFT JOIN calendar_staff_hours h ON h.agent_id = $3 WHERE t.id = $1`,
    [appt.tenant_id, appt.calendar_id, appt.agent_id],
  );
  const info = rows[0] || {};
  const business = info.company_name || 'OmniCore';
  const what = info.calendar_name || appt.title;
  const cancelled = kind === 'cancelled';
  const ics = t.icsFor({
    uid: `${appt.id}@omnicore`,
    start: appt.starts_at,
    end: appt.ends_at,
    summary: `${what} — ${business}`,
    description: appt.location
      ? `Location: ${appt.location}\nManage: ${manageUrl(appt)}`
      : `Manage: ${manageUrl(appt)}`,
    location: appt.location,
    organizerEmail: email.fromAddress(cfg),
    method: cancelled ? 'CANCEL' : 'REQUEST',
    status: cancelled ? 'CANCELLED' : 'CONFIRMED',
    sequence: appt.sequence || 0,
  });
  const heading = {
    booked:
      appt.status === 'pending'
        ? 'Booking received'
        : 'Your booking is confirmed',
    confirmed: 'Your booking is confirmed',
    rescheduled: 'Your booking was moved',
    cancelled: 'Your booking was cancelled',
    reminder: 'Reminder: your meeting is coming up',
  }[kind];
  const when = fmtWhen(appt.starts_at, appt.guest_timezone || info.agent_tz);
  const location = appt.location
    ? /^https?:\/\//.test(appt.location)
      ? `<a href="${esc(appt.location)}">${esc(appt.location)}</a>`
      : esc(appt.location)
    : '';
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:560px">
<h2 style="margin:0 0 12px">${esc(heading)}</h2>
<p><strong>${esc(what)}</strong> with ${esc(business)}${info.agent_name ? ` (${esc(info.agent_name)})` : ''}</p>
<p>${esc(when)}</p>${location ? `<p>Where: ${location}</p>` : ''}
${appt.status === 'pending' && kind === 'booked' ? '<p>We will confirm it shortly.</p>' : ''}
${cancelled ? '' : `<p><a href="${esc(manageUrl(appt))}">Reschedule or cancel</a></p>`}
</div>`;
  const transporter = email.buildTransporter(cfg);
  const from = { name: business, address: email.fromAddress(cfg) };
  // Bookings made by phone may have no guest email; staff still get theirs.
  if (appt.guest_email)
    await transporter.sendMail({
      from,
      to: appt.guest_email,
      subject: `${heading}: ${what}`,
      html,
      text: `${heading}\n${what} with ${business}\n${when}\n${appt.location ? `Where: ${appt.location}\n` : ''}${cancelled ? '' : `Reschedule or cancel: ${manageUrl(appt)}`}`,
      icalEvent: { method: cancelled ? 'CANCEL' : 'REQUEST', content: ics },
    });
  if (info.agent_email && kind !== 'reminder') {
    const staffWhen = fmtWhen(appt.starts_at, info.agent_tz);
    await transporter.sendMail({
      from,
      to: info.agent_email,
      subject: `${cancelled ? 'Cancelled' : kind === 'rescheduled' ? 'Moved' : 'New booking'}: ${what} with ${appt.guest_name}`,
      text: `${appt.guest_name}${appt.guest_email ? ` <${appt.guest_email}>` : ''}${appt.guest_phone ? `, ${appt.guest_phone}` : ''}\n${staffWhen}\n${appt.location || ''}`,
      icalEvent: { method: cancelled ? 'CANCEL' : 'REQUEST', content: ics },
    });
  }
}

module.exports = {
  httpError,
  staffHours,
  saveStaffHours,
  teamMembers,
  slugify,
  cleanCalendar,
  listCalendars,
  getCalendar,
  createCalendar,
  updateCalendar,
  deleteCalendar,
  calendarSlots,
  publicCalendar,
  publicView,
  bookPublic,
  bookByPhone,
  createAppointment,
  listAppointments,
  appointmentById,
  appointmentByToken,
  updateAppointment,
  reschedule,
  guestCancel,
  notify,
  fmtWhen,
  manageUrl,
};
