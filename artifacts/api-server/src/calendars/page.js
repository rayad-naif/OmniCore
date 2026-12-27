'use strict';

/**
 * calendars/page.js — the public booking page (/book/:slug) and the guest's
 * manage page (/book/manage/:token). Plain HTML plus one same-origin script
 * (strict CSP, no inline script); all text is set with textContent.
 */

const express = require('express');

const PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Book a time</title>
<style>
  :root { --bg:#f6f7fb; --card:#fff; --text:#0f172a; --muted:#64748b; --line:#e2e8f0; --brand:#b8892f; --soft:#f8f5ee; --err:#dc2626; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0a0f1c; --card:#111827; --text:#e5e7eb; --muted:#94a3b8; --line:#1f2937; --soft:#1a1f2b; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif; }
  main { max-width:880px; margin:0 auto; padding:24px 16px 48px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:16px; overflow:hidden; }
  .grid { display:grid; grid-template-columns: 280px 1fr; }
  @media (max-width: 760px) { .grid { grid-template-columns: 1fr; } }
  .info { padding:24px; border-right:1px solid var(--line); }
  @media (max-width: 760px) { .info { border-right:none; border-bottom:1px solid var(--line); } }
  .biz { color:var(--muted); font-size:14px; margin:0 0 4px; }
  h1 { font-size:22px; margin:0 0 12px; }
  .meta { color:var(--muted); font-size:14px; margin:6px 0; }
  .desc { white-space:pre-wrap; font-size:14px; margin-top:12px; }
  .pick { padding:24px; }
  .cal-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:12px; }
  .cal-head strong { font-size:16px; }
  .nav { background:none; border:1px solid var(--line); color:var(--text); border-radius:8px; width:34px; height:34px; cursor:pointer; font-size:16px; }
  .nav:disabled { opacity:.35; cursor:default; }
  .days { display:grid; grid-template-columns: repeat(7, 1fr); gap:4px; text-align:center; }
  .dow { font-size:12px; color:var(--muted); padding:4px 0; }
  .day { aspect-ratio:1; border:none; border-radius:999px; background:none; color:var(--muted); font-size:14px; cursor:default; }
  .day.open { background:var(--soft); color:var(--text); font-weight:600; cursor:pointer; }
  .day.open:hover, .day.sel { background:var(--brand); color:#fff; }
  .times { display:grid; grid-template-columns: repeat(auto-fill, minmax(110px,1fr)); gap:8px; margin-top:16px; }
  .time { border:1px solid var(--brand); color:var(--brand); background:none; border-radius:8px; padding:9px; font-size:14px; font-weight:600; cursor:pointer; }
  .time:hover { background:var(--brand); color:#fff; }
  label { display:block; font-size:13px; color:var(--muted); margin:12px 0 4px; }
  input, textarea, select { width:100%; padding:10px 12px; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--text); font:inherit; }
  textarea { min-height:80px; }
  .btn { background:var(--brand); color:#fff; border:none; border-radius:8px; padding:11px 18px; font-size:15px; font-weight:600; cursor:pointer; margin-top:16px; }
  .btn.ghost { background:none; color:var(--text); border:1px solid var(--line); }
  .btn:disabled { opacity:.6; }
  .err { color:var(--err); font-size:14px; margin-top:10px; }
  .muted { color:var(--muted); font-size:13px; }
  .tz { margin-top:16px; }
  .done { padding:40px 24px; text-align:center; }
  .done h2 { margin:0 0 8px; }
  .hide { display:none; }
  a { color:var(--brand); }
</style>
</head>
<body>
<main>
  <div class="card"><div class="grid">
    <section class="info">
      <p class="biz" id="biz"></p>
      <h1 id="title">Loading…</h1>
      <p class="meta" id="duration"></p>
      <p class="meta" id="where"></p>
      <p class="meta" id="chosen"></p>
      <div class="desc" id="desc"></div>
    </section>
    <section class="pick">
      <div id="step-date">
        <div class="cal-head">
          <button class="nav" id="prev" type="button" aria-label="Previous month">‹</button>
          <strong id="month"></strong>
          <button class="nav" id="next" type="button" aria-label="Next month">›</button>
        </div>
        <div class="days" id="days"></div>
        <div id="times-wrap" class="hide"><p class="muted" id="day-label"></p><div class="times" id="times"></div></div>
        <p class="muted" id="empty"></p>
        <div class="tz"><label for="tz">Time zone</label><select id="tz"></select></div>
      </div>
      <form id="step-form" class="hide" novalidate>
        <button class="btn ghost" id="back" type="button">‹ Back</button>
        <label for="f-name">Your name</label><input id="f-name" autocomplete="name" required>
        <label for="f-email">Email</label><input id="f-email" type="email" autocomplete="email" required>
        <label for="f-phone" id="l-phone">Phone (optional)</label><input id="f-phone" type="tel" autocomplete="tel">
        <div id="questions"></div>
        <button class="btn" id="submit" type="submit">Confirm booking</button>
        <p class="err" id="form-err"></p>
      </form>
      <div id="step-manage" class="hide">
        <p id="m-status"></p>
        <button class="btn" id="m-move" type="button">Pick a new time</button>
        <button class="btn ghost" id="m-cancel" type="button">Cancel booking</button>
        <div id="m-cancel-box" class="hide"><label for="m-reason">Reason (optional)</label><textarea id="m-reason"></textarea><button class="btn" id="m-cancel-go" type="button">Cancel this booking</button></div>
        <p class="err" id="m-err"></p>
      </div>
      <div id="step-done" class="done hide"><h2 id="d-title"></h2><p id="d-text"></p><p class="muted" id="d-extra"></p></div>
      <p class="err" id="load-err"></p>
    </section>
  </div></div>
</main>
<script src="/book/assets/book.js"></script>
</body>
</html>`;

const SCRIPT = String.raw`(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var path = location.pathname.replace(/\/+$/, '').split('/');
  var manageToken = path[2] === 'manage' ? path[3] : null;
  var slug = manageToken ? null : path[2];
  var api = manageToken ? '/api/book/manage/' + encodeURIComponent(manageToken) : '/api/book/' + encodeURIComponent(slug);
  var tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  var view = new Date(); view.setDate(1);
  var slots = [];
  var chosen = null;
  var info = null;
  var rescheduling = false;

  function show(id) {
    ['step-date', 'step-form', 'step-manage', 'step-done'].forEach(function (s) { $(s).classList.toggle('hide', s !== id); });
  }
  function fmt(iso, opts) { return new Intl.DateTimeFormat(undefined, Object.assign({ timeZone: tz }, opts)).format(new Date(iso)); }
  function dayKey(iso) {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    return p;
  }
  function req(url, opts) {
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
        return j;
      });
    });
  }

  function fillZones() {
    var zones = [];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) { zones = [tz]; }
    if (zones.indexOf(tz) < 0) zones.unshift(tz);
    zones.forEach(function (z) { var o = document.createElement('option'); o.value = z; o.textContent = z.replace(/_/g, ' '); $('tz').appendChild(o); });
    $('tz').value = tz;
    $('tz').addEventListener('change', function () { tz = $('tz').value; render(); });
  }

  function loadSlots() {
    var from = new Date(view.getFullYear(), view.getMonth(), 1);
    var to = new Date(view.getFullYear(), view.getMonth() + 1, 1);
    if (from < new Date()) from = new Date();
    $('empty').textContent = 'Loading times…';
    var url = (manageToken ? api + '/slots' : api + '/slots') + '?from=' + encodeURIComponent(from.toISOString()) + '&to=' + encodeURIComponent(to.toISOString());
    return req(url).then(function (j) { slots = j.slots || []; render(); }).catch(function (e) { $('empty').textContent = e.message; });
  }

  function render() {
    $('month').textContent = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(view);
    var now = new Date();
    $('prev').disabled = view.getFullYear() === now.getFullYear() && view.getMonth() <= now.getMonth();
    var byDay = {};
    slots.forEach(function (s) { var k = dayKey(s); (byDay[k] = byDay[k] || []).push(s); });
    var days = $('days');
    days.textContent = '';
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach(function (d) { var e = document.createElement('div'); e.className = 'dow'; e.textContent = d; days.appendChild(e); });
    var first = new Date(view.getFullYear(), view.getMonth(), 1);
    var lead = (first.getDay() + 6) % 7;
    for (var i = 0; i < lead; i++) days.appendChild(document.createElement('div'));
    var n = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    var any = false;
    for (var d = 1; d <= n; d++) {
      (function (d) {
        var key = view.getFullYear() + '-' + String(view.getMonth() + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'day'; b.textContent = String(d);
        if (byDay[key]) {
          any = true;
          b.classList.add('open');
          b.setAttribute('aria-label', key + ', ' + byDay[key].length + ' times');
          b.addEventListener('click', function () {
            Array.prototype.forEach.call(days.querySelectorAll('.sel'), function (x) { x.classList.remove('sel'); });
            b.classList.add('sel');
            showTimes(key, byDay[key]);
          });
        } else b.disabled = true;
        days.appendChild(b);
      })(d);
    }
    $('times-wrap').classList.add('hide');
    $('empty').textContent = any ? '' : 'No free times this month. Try the next month.';
  }

  function showTimes(key, list) {
    $('day-label').textContent = fmt(list[0], { weekday: 'long', day: 'numeric', month: 'long' });
    var box = $('times');
    box.textContent = '';
    list.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'time';
      b.textContent = fmt(s, { hour: '2-digit', minute: '2-digit' });
      b.addEventListener('click', function () { pick(s); });
      box.appendChild(b);
    });
    $('times-wrap').classList.remove('hide');
  }

  function pick(s) {
    chosen = s;
    $('chosen').textContent = fmt(s, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' (' + tz.replace(/_/g, ' ') + ')';
    if (rescheduling) return moveTo(s);
    show('step-form');
    $('f-name').focus();
  }

  function moveTo(s) {
    $('m-err').textContent = '';
    req(api + '/reschedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start: s }) })
      .then(function () {
        $('d-title').textContent = 'Your booking was moved';
        $('d-text').textContent = fmt(s, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' (' + tz.replace(/_/g, ' ') + ')';
        $('d-extra').textContent = 'We have emailed you the updated invitation.';
        show('step-done');
      })
      .catch(function (e) { show('step-manage'); $('m-err').textContent = e.message; loadSlots(); });
  }

  function startBooking() {
    req(api).then(function (c) {
      info = c;
      document.title = c.name + (c.business ? ' · ' + c.business : '');
      if (c.color) document.documentElement.style.setProperty('--brand', c.color);
      $('biz').textContent = c.business;
      $('title').textContent = c.name;
      $('duration').textContent = '⏱ ' + c.duration_min + ' minutes';
      $('where').textContent = '📍 ' + c.location;
      $('desc').textContent = c.description || '';
      if (c.require_phone) { $('l-phone').textContent = 'Phone'; $('f-phone').required = true; }
      (c.questions || []).forEach(function (q) {
        var l = document.createElement('label'); l.textContent = q.label + (q.required ? '' : ' (optional)'); l.htmlFor = 'q-' + q.id;
        var f = document.createElement(q.multiline ? 'textarea' : 'input'); f.id = 'q-' + q.id; f.dataset.q = q.id; if (q.required) f.required = true;
        $('questions').appendChild(l); $('questions').appendChild(f);
      });
      show('step-date');
      loadSlots();
    }).catch(function (e) { $('title').textContent = 'Booking page'; $('load-err').textContent = e.message; show(null); });

    $('step-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      $('form-err').textContent = '';
      var answers = {};
      Array.prototype.forEach.call(document.querySelectorAll('[data-q]'), function (f) { answers[f.dataset.q] = f.value; });
      $('submit').disabled = true;
      req(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        start: chosen, name: $('f-name').value, email: $('f-email').value, phone: $('f-phone').value, timezone: tz, answers: answers,
      }) }).then(function (r) {
        $('d-title').textContent = r.status === 'pending' ? 'Booking received' : 'You are booked';
        $('d-text').textContent = fmt(r.starts_at, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' (' + tz.replace(/_/g, ' ') + ')';
        $('d-extra').textContent = 'A confirmation with a calendar invite is on its way to ' + $('f-email').value + '.' + (r.status === 'pending' ? ' We will confirm it shortly.' : '');
        show('step-done');
      }).catch(function (e) {
        $('submit').disabled = false;
        $('form-err').textContent = e.message;
        if (/no longer available|just taken/i.test(e.message)) { show('step-date'); loadSlots(); }
      });
    });
    $('back').addEventListener('click', function () { show('step-date'); });
  }

  function startManage() {
    req(api).then(function (a) {
      info = a;
      if (a.color) document.documentElement.style.setProperty('--brand', a.color);
      document.title = 'Your booking · ' + a.business;
      $('biz').textContent = a.business;
      $('title').textContent = a.calendar;
      $('duration').textContent = '🗓 ' + fmt(a.starts_at, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' (' + tz.replace(/_/g, ' ') + ')';
      $('where').textContent = a.location ? '📍 ' + a.location : '';
      $('m-status').textContent = a.status === 'cancelled' ? 'This booking is cancelled.' : a.can_change ? 'Hi ' + a.guest_name + ', you can move or cancel this booking.' : 'This booking can no longer be changed.';
      ['m-move', 'm-cancel'].forEach(function (id) { $(id).classList.toggle('hide', !a.can_change); });
      show('step-manage');
    }).catch(function (e) { $('title').textContent = 'Your booking'; $('load-err').textContent = e.message; show(null); });
    $('m-move').addEventListener('click', function () { rescheduling = true; show('step-date'); loadSlots(); });
    $('m-cancel').addEventListener('click', function () { $('m-cancel-box').classList.toggle('hide'); });
    $('m-cancel-go').addEventListener('click', function () {
      $('m-err').textContent = '';
      req(api + '/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: $('m-reason').value }) })
        .then(function () { $('d-title').textContent = 'Booking cancelled'; $('d-text').textContent = 'We have let ' + (info.business || 'them') + ' know.'; $('d-extra').textContent = ''; show('step-done'); })
        .catch(function (e) { $('m-err').textContent = e.message; });
    });
  }

  $('prev').addEventListener('click', function () { view = new Date(view.getFullYear(), view.getMonth() - 1, 1); loadSlots(); });
  $('next').addEventListener('click', function () { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); loadSlots(); });
  fillZones();
  if (manageToken) startManage(); else startBooking();
})();`;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "form-action 'self'",
  "base-uri 'none'",
  'frame-ancestors *',
].join('; ');

const pageRouter = express.Router();
pageRouter.get('/assets/book.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(SCRIPT);
});
pageRouter.get(['/manage/:token', '/:slug'], (req, res) => {
  const manage = Boolean(req.params.token);
  res.removeHeader('Content-Security-Policy');
  // Booking pages may be embedded on the business's own site; the private
  // manage page may not.
  if (!manage) res.removeHeader('X-Frame-Options');
  res.setHeader(
    'Content-Security-Policy',
    manage ? CSP.replace('frame-ancestors *', "frame-ancestors 'none'") : CSP,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('html').send(PAGE);
});

module.exports = { pageRouter };
