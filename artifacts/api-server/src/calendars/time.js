'use strict';

/**
 * calendars/time.js — time zones and free-slot calculation, using only Intl.
 * Pure functions (no database), so they are easy to test.
 *
 * Weekly hours look like { mon: [["09:00","17:00"]], tue: [...], ... } in the
 * staff member's time zone. Overrides map a date to its hours for that day
 * ([] = day off): { "2026-12-31": [] }.
 */

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MIN = 60_000;

function isValidZone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const fmtCache = new Map();
function partsIn(date, tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return {
    y: Number(o.year),
    m: Number(o.month),
    d: Number(o.day),
    h: Number(o.hour),
    min: Number(o.minute),
    s: Number(o.second),
    weekday: o.weekday.slice(0, 3).toLowerCase(),
  };
}

/** Minutes that `tz` is ahead of UTC at `date`. */
function offsetMinutes(date, tz) {
  const p = partsIn(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / MIN);
}

/** The UTC instant of a wall-clock time (YYYY-MM-DD, HH:MM) in `tz`. */
function zonedToUtc(dateStr, timeStr, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [h, mi] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  // Two passes handle the hour around a daylight-saving change.
  let t = guess - offsetMinutes(new Date(guess), tz) * MIN;
  t = guess - offsetMinutes(new Date(t), tz) * MIN;
  return new Date(t);
}

/** YYYY-MM-DD of `date` in `tz`. */
function dateIn(date, tz) {
  const p = partsIn(date, tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** HH:MM of `date` in `tz`. */
function timeIn(date, tz) {
  const p = partsIn(date, tz);
  return `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

const weekdayOf = (dateStr) =>
  DAYS[new Date(`${dateStr}T12:00:00Z`).getUTCDay()];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Validates and normalises weekly hours. Throws on bad input. */
function cleanHours(hours = {}) {
  const out = {};
  for (const day of DAYS) {
    const ranges = Array.isArray(hours[day]) ? hours[day] : [];
    out[day] = ranges
      .filter((r) => Array.isArray(r) && HHMM.test(r[0]) && HHMM.test(r[1]))
      .filter((r) => r[0] < r[1])
      .map((r) => [r[0], r[1]])
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(0, 6);
  }
  return out;
}

const DEFAULT_HOURS = cleanHours({
  mon: [['09:00', '17:00']],
  tue: [['09:00', '17:00']],
  wed: [['09:00', '17:00']],
  thu: [['09:00', '17:00']],
  fri: [['09:00', '17:00']],
});

/**
 * Free start times for one staff member between `from` and `to` (UTC Dates).
 *
 * opts: { tz, hours, overrides, durationMin, intervalMin, bufferBeforeMin,
 *         bufferAfterMin, minNoticeMin, maxDaysAhead, busy: [{start,end}], now }
 * Returns ISO strings (UTC), sorted.
 */
function freeSlots(opts) {
  const {
    tz,
    hours,
    overrides = {},
    durationMin,
    intervalMin = durationMin,
    bufferBeforeMin = 0,
    bufferAfterMin = 0,
    minNoticeMin = 0,
    maxDaysAhead = 60,
    busy = [],
    now = new Date(),
  } = opts;
  const earliest = now.getTime() + minNoticeMin * MIN;
  const latest = now.getTime() + maxDaysAhead * 24 * 60 * MIN;
  const from = Math.max(opts.from.getTime(), earliest);
  const to = Math.min(opts.to.getTime(), latest);
  if (from >= to) return [];
  const blocks = busy
    .map((b) => ({
      start: new Date(b.start).getTime() - bufferAfterMin * MIN,
      end: new Date(b.end).getTime() + bufferBeforeMin * MIN,
    }))
    .sort((a, b) => a.start - b.start);

  const out = [];
  let day = addDays(dateIn(new Date(from), tz), -1);
  const lastDay = addDays(dateIn(new Date(to), tz), 1);
  const step = Math.max(5, intervalMin) * MIN;
  const len = durationMin * MIN;
  while (day <= lastDay) {
    const ranges = Object.prototype.hasOwnProperty.call(overrides, day)
      ? overrides[day]
      : hours[weekdayOf(day)] || [];
    for (const [a, b] of ranges) {
      const start = zonedToUtc(day, a, tz).getTime();
      const end = zonedToUtc(day, b, tz).getTime();
      for (let t = start; t + len <= end; t += step) {
        if (t < from || t >= to) continue;
        const clash = blocks.some((x) => t < x.end && t + len > x.start);
        if (!clash) out.push(new Date(t).toISOString());
      }
    }
    day = addDays(day, 1);
  }
  return [...new Set(out)].sort();
}

/** An .ics file (RFC 5545) for one appointment. */
function icsFor({
  uid,
  start,
  end,
  summary,
  description,
  location,
  organizerEmail,
  method = 'REQUEST',
  status = 'CONFIRMED',
  sequence = 0,
}) {
  const stamp = (d) =>
    new Date(d)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  const esc = (s) =>
    String(s || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/([,;])/g, '\\$1');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OmniCore//Calendars//EN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${status}`,
    `SUMMARY:${esc(summary)}`,
    description ? `DESCRIPTION:${esc(description)}` : null,
    location ? `LOCATION:${esc(location)}` : null,
    organizerEmail ? `ORGANIZER:mailto:${organizerEmail}` : null,
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  // Fold lines longer than 75 octets.
  return lines
    .map((l) => {
      const parts = [];
      let s = l;
      while (Buffer.byteLength(s) > 75) {
        let cut = 75;
        while (Buffer.byteLength(s.slice(0, cut)) > 75) cut--;
        parts.push(s.slice(0, cut));
        s = ` ${s.slice(cut)}`;
      }
      parts.push(s);
      return parts.join('\r\n');
    })
    .join('\r\n');
}

module.exports = {
  DAYS,
  DEFAULT_HOURS,
  isValidZone,
  offsetMinutes,
  zonedToUtc,
  dateIn,
  timeIn,
  addDays,
  weekdayOf,
  cleanHours,
  freeSlots,
  icsFor,
};
