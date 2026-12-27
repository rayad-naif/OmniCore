'use strict';

/**
 * communities/page.js — the member portal (/community/:slug): sign in by email
 * link, feed with spaces, posts, comments and likes, classroom, leaderboard.
 * Plain HTML plus one same-origin script; every piece of text is set with
 * textContent. Lesson videos play only from YouTube (no-cookie), Vimeo, Loom
 * or a direct video file (see util.videoEmbed and the CSP below).
 */

const express = require('express');

const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Community</title>
<style>
:root{--bg:#f6f7fb;--card:#fff;--text:#0f172a;--muted:#64748b;--line:#e2e8f0;--brand:#b8892f;--soft:#f8f5ee}
@media(prefers-color-scheme:dark){:root{--bg:#0a0f1c;--card:#111827;--text:#e5e7eb;--muted:#94a3b8;--line:#1f2937;--soft:#1a1f2b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
header{background:var(--card);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5}
.bar{max-width:960px;margin:0 auto;padding:10px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.logo{width:34px;height:34px;border-radius:9px;background:var(--brand);color:#fff;display:grid;place-items:center;font-weight:700}
h1{font-size:17px;margin:0}nav{display:flex;gap:4px;margin-left:auto;flex-wrap:wrap}
nav button{background:none;border:0;color:var(--muted);padding:8px 10px;border-radius:8px;font:inherit;cursor:pointer}nav button.on{color:var(--text);background:var(--soft);font-weight:600}
main{max-width:960px;margin:0 auto;padding:20px 16px 60px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:12px}
.muted{color:var(--muted);font-size:13px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
input,textarea,select{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--text);font:inherit}
textarea{min-height:80px;resize:vertical}
.btn{background:var(--brand);color:#fff;border:0;border-radius:10px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer}
.btn.ghost{background:none;color:var(--text);border:1px solid var(--line)}.btn:disabled{opacity:.6}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.chip{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:999px;padding:5px 12px;font:inherit;font-size:13px;cursor:pointer}.chip.on{background:var(--text);color:var(--card)}
.author{font-weight:600}.badge{font-size:11px;border-radius:999px;padding:1px 7px;background:var(--soft);color:var(--brand);margin-left:6px}
.body{white-space:pre-wrap;word-wrap:break-word;margin:8px 0}.title{font-weight:700;font-size:16px;margin-top:6px}
.acts{display:flex;gap:14px;font-size:13px;color:var(--muted)}.acts button{background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0}.acts .liked{color:var(--brand);font-weight:600}
.comment{border-left:2px solid var(--line);padding:6px 0 6px 10px;margin:8px 0}.reply{margin-left:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.course{cursor:pointer}.bar-bg{height:6px;background:var(--soft);border-radius:99px;overflow:hidden;margin-top:8px}.bar-fg{height:100%;background:var(--brand)}
.lesson-list button{display:block;width:100%;text-align:left;background:none;border:0;padding:7px 8px;border-radius:8px;color:var(--text);font:inherit;cursor:pointer}.lesson-list button:hover,.lesson-list button.on{background:var(--soft)}
.layout{display:grid;grid-template-columns:260px 1fr;gap:16px}@media(max-width:760px){.layout{grid-template-columns:1fr}}
.video{position:relative;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#000}.video iframe,.video video{position:absolute;inset:0;width:100%;height:100%;border:0}
.err{color:#dc2626;font-size:14px}.ok{color:#059669;font-size:14px}.hide{display:none}a{color:var(--brand)}
table{width:100%;border-collapse:collapse}td{padding:8px 4px;border-bottom:1px solid var(--line)}
</style></head><body>
<header><div class="bar"><div class="logo" id="logo"></div><div><h1 id="name">Community</h1><div class="muted" id="sub"></div></div>
<nav id="nav" class="hide"><button data-v="feed">Community</button><button data-v="classroom">Classroom</button><button data-v="leaders">Leaderboard</button><button data-v="profile">Profile</button></nav></div></header>
<main id="main"><p class="muted">Loading…</p></main>
<script src="/community/assets/portal.js"></script></body></html>`;

const SCRIPT = String.raw`(function(){'use strict';
var slug = location.pathname.split('/')[2];
var API = '/api/community/' + encodeURIComponent(slug);
var KEY = 'oc-community-' + slug;
var token = ''; try { token = localStorage.getItem(KEY) || ''; } catch (e) {}
var info = null, space = '', view = 'feed';
var main = document.getElementById('main');
function el(tag, props, kids) { var e = document.createElement(tag); props = props || {};
  Object.keys(props).forEach(function (k) { if (k === 'text') e.textContent = props[k]; else if (k === 'on') Object.keys(props.on).forEach(function (ev) { e.addEventListener(ev, props.on[ev]); }); else if (k === 'cls') e.className = props[k]; else e.setAttribute(k, props[k]); });
  (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }); return e; }
function clear() { main.textContent = ''; }
function req(path, method, body) {
  return fetch(API + path, { method: method || 'GET', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401 && token) { setToken(''); } if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; }); });
}
function setToken(t) { token = t; try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {} }
function ago(d) { var s = (Date.now() - new Date(d)) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; return new Date(d).toLocaleDateString(); }
function money(m, c) { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: c.toUpperCase() }).format(m / 100); } catch (e) { return (m / 100) + ' ' + c; } }
function lvlName(n) { var l = (info.levels || [])[n - 1]; return l ? l.name : 'Level ' + n; }

function load() {
  return req('').then(function (c) {
    info = c; document.title = c.name; document.documentElement.style.setProperty('--brand', c.color || '#b8892f');
    document.getElementById('name').textContent = c.name; document.getElementById('logo').textContent = (c.name || '?').charAt(0).toUpperCase();
    document.getElementById('sub').textContent = c.members + ' members' + (c.business ? ' · ' + c.business : '');
    document.getElementById('nav').classList.toggle('hide', !c.me);
    if (c.me) show(view); else joinView();
  }).catch(function (e) { clear(); main.appendChild(el('p', { cls: 'err', text: e.message })); });
}

function joinView(msg) {
  clear();
  var email = el('input', { type: 'email', placeholder: 'you@example.com', autocomplete: 'email', 'aria-label': 'Email' });
  var name = el('input', { placeholder: 'Your name', autocomplete: 'name', 'aria-label': 'Name' });
  var out = el('p', { cls: 'muted' });
  var policy = info.join_policy === 'paid' ? 'Membership: ' + money(info.price, info.currency) + '. You will pay on the next page.' : info.join_policy === 'approval' ? 'New members are approved by the admins.' : 'Free to join.';
  var btn = el('button', { cls: 'btn', text: 'Continue', on: { click: function () {
    btn.disabled = true; out.className = 'muted'; out.textContent = '';
    req('/join', 'POST', { email: email.value, name: name.value }).then(function (r) {
      if (r.status === 'payment_required' && r.pay_url) { location.href = r.pay_url; return; }
      out.className = 'ok';
      out.textContent = r.status === 'pending' ? 'Thanks! The admins will review your request; you will get an email when you are in.' : 'Check your inbox: we sent you a sign-in link (it expires in 30 minutes).';
    }).catch(function (e) { out.className = 'err'; out.textContent = e.message; }).then(function () { btn.disabled = false; });
  } } });
  main.appendChild(el('div', { cls: 'card' }, [el('h2', { text: info.name }), el('p', { cls: 'body', text: info.description || '' }), el('p', { cls: 'muted', text: policy }),
    msg ? el('p', { cls: 'err', text: msg }) : null, el('div', { style: 'display:grid;gap:8px;max-width:420px' }, [name, email, btn]), out,
    el('p', { cls: 'muted', text: 'Already a member? Enter your email to get a sign-in link.' })]));
}

function show(v) {
  view = v;
  Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) { b.classList.toggle('on', b.dataset.v === v); });
  if (v === 'feed') feedView(); else if (v === 'classroom') classroomView(); else if (v === 'leaders') leadersView(); else profileView();
}
document.getElementById('nav').addEventListener('click', function (e) { if (e.target.dataset.v) show(e.target.dataset.v); });

function feedView() {
  clear();
  var chips = el('div', { cls: 'chips' });
  [{ id: '', name: 'All' }].concat(info.spaces).forEach(function (s) { chips.appendChild(el('button', { cls: 'chip' + (space === s.id ? ' on' : ''), text: s.name, on: { click: function () { space = s.id; feedView(); } } })); });
  var title = el('input', { placeholder: 'Title (optional)', 'aria-label': 'Title' });
  var body = el('textarea', { placeholder: 'Write something…', 'aria-label': 'Post' });
  var sp = el('select', { 'aria-label': 'Space' });
  info.spaces.forEach(function (s) { if (!s.admin_only || info.me.role !== 'member') sp.appendChild(el('option', { value: s.id, text: s.name })); });
  if (space) sp.value = space;
  var err = el('p', { cls: 'err' });
  var post = el('button', { cls: 'btn', text: 'Post', on: { click: function () { post.disabled = true; err.textContent = '';
    req('/posts', 'POST', { title: title.value, body: body.value, space_id: sp.value }).then(feedView).catch(function (e) { err.textContent = e.message; post.disabled = false; }); } } });
  main.appendChild(chips);
  main.appendChild(el('div', { cls: 'card' }, [title, el('div', { style: 'height:8px' }), body, el('div', { cls: 'row', style: 'margin-top:8px' }, [el('div', { style: 'flex:1;min-width:160px' }, [sp]), post]), err]));
  var list = el('div'); main.appendChild(list);
  req('/feed' + (space ? '?spaceId=' + space : '')).then(function (posts) {
    if (!posts.length) list.appendChild(el('p', { cls: 'muted', text: 'No posts yet. Start the conversation!' }));
    posts.forEach(function (p) { list.appendChild(postCard(p)); });
  });
}

function authorLine(x) {
  return el('div', { cls: 'row' }, [el('span', { cls: 'author', text: x.author }), x.author_staff ? el('span', { cls: 'badge', text: 'Admin' }) : x.author_level ? el('span', { cls: 'badge', text: 'Lv ' + x.author_level }) : null,
    el('span', { cls: 'muted', text: '· ' + ago(x.created_at) + (x.space_name ? ' · ' + x.space_name : '') }), x.pinned ? el('span', { cls: 'badge', text: 'Pinned' }) : null]);
}

function likeBtn(target, x) {
  var b = el('button', { cls: x.liked ? 'liked' : '', text: '👍 ' + x.likes, on: { click: function () {
    req('/like', 'POST', { target: target, id: x.id }).then(function (r) { x.liked = r.liked; x.likes = r.likes; b.textContent = '👍 ' + r.likes; b.className = r.liked ? 'liked' : ''; });
  } } }); return b;
}

function postCard(p) {
  var box = el('div', { cls: 'hide' });
  var canDel = p.member_id === info.me.id || info.me.role !== 'member';
  var count = el('button', { text: '💬 ' + p.comments, on: { click: function () { box.classList.toggle('hide'); if (!box.classList.contains('hide')) loadComments(p, box, count); } } });
  var card = el('div', { cls: 'card' }, [authorLine(p), p.title ? el('div', { cls: 'title', text: p.title }) : null, el('div', { cls: 'body', text: p.body }),
    p.link_url ? el('a', { href: p.link_url, target: '_blank', rel: 'noopener noreferrer nofollow', text: p.link_url }) : null,
    el('div', { cls: 'acts' }, [likeBtn('post', p), count, canDel ? el('button', { text: 'Delete', on: { click: function () { if (confirm('Delete this post?')) req('/posts/' + p.id, 'DELETE').then(function () { card.remove(); }); } } }) : null]), box]);
  return card;
}

function loadComments(p, box, count) {
  box.textContent = '';
  req('/posts/' + p.id + '/comments').then(function (cs) {
    var top = cs.filter(function (c) { return !c.parent_id; });
    top.forEach(function (c) { box.appendChild(commentEl(p, c, box, count)); cs.filter(function (r) { return r.parent_id === c.id; }).forEach(function (r) { var e = commentEl(p, r, box, count); e.classList.add('reply'); box.appendChild(e); }); });
    box.appendChild(composer(p, null, box, count));
  });
}
function commentEl(p, c, box, count) {
  var canDel = c.member_id === info.me.id || info.me.role !== 'member';
  return el('div', { cls: 'comment' }, [authorLine(c), el('div', { cls: 'body', text: c.body }), el('div', { cls: 'acts' }, [likeBtn('comment', c),
    el('button', { text: 'Reply', on: { click: function (e) { e.target.parentNode.parentNode.appendChild(composer(p, c.id, box, count)); } } }),
    canDel ? el('button', { text: 'Delete', on: { click: function () { req('/comments/' + c.id, 'DELETE').then(function () { loadComments(p, box, count); }); } } }) : null])]);
}
function composer(p, parent, box, count) {
  var t = el('textarea', { placeholder: parent ? 'Write a reply…' : 'Write a comment…', style: 'min-height:50px', 'aria-label': 'Comment' });
  var b = el('button', { cls: 'btn', text: parent ? 'Reply' : 'Comment', on: { click: function () { b.disabled = true;
    req('/posts/' + p.id + '/comments', 'POST', { body: t.value, parent_id: parent }).then(function () { p.comments++; count.textContent = '💬 ' + p.comments; loadComments(p, box, count); }).catch(function (e) { alert(e.message); b.disabled = false; }); } } });
  return el('div', { style: 'display:grid;gap:6px;margin-top:8px' }, [t, el('div', {}, [b])]);
}

function classroomView() {
  clear(); var grid = el('div', { cls: 'grid' }); main.appendChild(grid);
  req('/courses').then(function (cs) {
    if (!cs.length) grid.appendChild(el('p', { cls: 'muted', text: 'No courses yet.' }));
    cs.forEach(function (c) {
      var pct = c.lessons ? Math.round(100 * c.done / c.lessons) : 0;
      grid.appendChild(el('div', { cls: 'card course', on: { click: function () { if (!c.locked) courseView(c.id); } } }, [el('div', { cls: 'title', text: (c.locked ? '🔒 ' : '') + c.title }), el('p', { cls: 'muted', text: c.description }),
        c.locked ? el('p', { cls: 'muted', text: 'Unlocks at level ' + c.min_level + ' (' + lvlName(c.min_level) + ')' }) : el('div', {}, [el('div', { cls: 'muted', text: pct + '% complete · ' + c.lessons + (c.lessons === 1 ? ' lesson' : ' lessons') }), el('div', { cls: 'bar-bg' }, [el('div', { cls: 'bar-fg', style: 'width:' + pct + '%' })])])]));
    });
  });
}

function courseView(id, lessonId) {
  clear();
  req('/courses/' + id).then(function (c) {
    var side = el('div', { cls: 'card lesson-list' }, [el('button', { text: '‹ All courses', on: { click: classroomView } }), el('div', { cls: 'title', text: c.title })]);
    var content = el('div', { cls: 'card' });
    var first = null;
    c.modules.forEach(function (m) {
      side.appendChild(el('div', { cls: 'muted', style: 'margin-top:10px', text: m.title }));
      m.lessons.forEach(function (l) { if (!first) first = l.id; side.appendChild(el('button', { cls: l.id === lessonId ? 'on' : '', text: (l.done ? '✓ ' : '○ ') + l.title, on: { click: function () { courseView(id, l.id); } } })); });
    });
    main.appendChild(el('div', { cls: 'layout' }, [side, content]));
    var target = lessonId || first;
    if (!target) { content.appendChild(el('p', { cls: 'muted', text: 'No lessons yet.' })); return; }
    req('/lessons/' + target).then(function (l) {
      content.appendChild(el('h2', { text: l.title, style: 'margin-top:0' }));
      if (l.embed) { var v = l.embed.kind === 'video' ? el('video', { src: l.embed.src, controls: '' }) : el('iframe', { src: l.embed.src, allow: 'autoplay; fullscreen; picture-in-picture', allowfullscreen: '', title: l.title });
        content.appendChild(el('div', { cls: 'video' }, [v])); }
      if (l.body) content.appendChild(el('div', { cls: 'body', text: l.body }));
      (l.resources || []).forEach(function (r) { content.appendChild(el('p', {}, [el('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', text: '📎 ' + r.title })])); });
      var isDone = c.modules.some(function (m) { return m.lessons.some(function (x) { return x.id === l.id && x.done; }); });
      content.appendChild(el('button', { cls: isDone ? 'btn ghost' : 'btn', text: isDone ? '✓ Completed (undo)' : 'Mark as complete', on: { click: function () { req('/lessons/' + l.id + '/progress', 'POST', { done: !isDone }).then(function () { courseView(id, l.id); }); } } }));
    }).catch(function (e) { content.appendChild(el('p', { cls: 'err', text: e.message })); });
  }).catch(function (e) { main.appendChild(el('p', { cls: 'err', text: e.message })); });
}

function leadersView() {
  clear();
  var me = info.me;
  main.appendChild(el('div', { cls: 'card' }, [el('div', { cls: 'title', text: 'You: level ' + me.level + ' · ' + lvlName(me.level) }), el('p', { cls: 'muted', text: me.points + ' points' + (me.next_at ? ' · ' + me.to_next + ' more to reach level ' + (me.level + 1) : '') + '. You earn a point when someone likes your post or comment.' })]));
  var lv = el('div', { cls: 'card' }, [el('div', { cls: 'title', text: 'Levels' })]);
  (info.levels || []).forEach(function (l) { lv.appendChild(el('div', { cls: 'muted', text: 'Level ' + l.level + ' · ' + l.name + ' · ' + l.points + ' points' })); });
  var tb = el('table'); main.appendChild(el('div', { cls: 'card' }, [el('div', { cls: 'title', text: 'Leaderboard' }), tb])); main.appendChild(lv);
  req('/leaderboard').then(function (rows) { rows.forEach(function (r) { tb.appendChild(el('tr', {}, [el('td', { text: '#' + r.rank }), el('td', { text: r.name }), el('td', { cls: 'muted', text: 'Lv ' + r.level }), el('td', { text: r.points + ' pts', style: 'text-align:right' })])); }); });
}

function profileView() {
  clear();
  var n = el('input', { value: info.me.name || '', 'aria-label': 'Name' }); var b = el('textarea', { 'aria-label': 'Bio' }); b.value = info.me.bio || '';
  var out = el('p', { cls: 'muted' });
  main.appendChild(el('div', { cls: 'card', style: 'display:grid;gap:8px;max-width:520px' }, [el('div', { cls: 'title', text: 'Your profile' }), el('div', { cls: 'muted', text: info.me.email }), n, b,
    el('div', { cls: 'row' }, [el('button', { cls: 'btn', text: 'Save', on: { click: function () { req('/me', 'PATCH', { name: n.value, bio: b.value }).then(function () { out.textContent = 'Saved.'; info.me.name = n.value; }); } } }),
      el('button', { cls: 'btn ghost', text: 'Sign out', on: { click: function () { req('/logout', 'POST').then(function () { setToken(''); load(); }); } } })]), out]));
}

var params = new URLSearchParams(location.search);
var login = params.get('login');
if (login) {
  history.replaceState(null, '', location.pathname);
  fetch(API + '/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: login }) })
    .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); return j; }); })
    .then(function (j) { setToken(j.session); load(); })
    .catch(function (e) { req('').then(function (c) { info = c; joinView(e.message); }); });
} else load();
})();`;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data: https:",
  'media-src https:',
  'frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com',
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

const pageRouter = express.Router();
pageRouter.get('/assets/portal.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(SCRIPT);
});
pageRouter.get('/:slug', (_req, res) => {
  res.removeHeader('Content-Security-Policy');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('html').send(PAGE);
});

module.exports = { pageRouter };
