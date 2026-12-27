'use strict';

/**
 * communities/service.js — communities, members and sign-in, feed, classroom.
 */

const { pool } = require('../lib/db');
const { publicAppUrl } = require('../lib/env');
const logger = require('../utils/logger');
const u = require('./util');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Communities (staff) ──────────────────────────────────────────────────────
async function list(tenantId) {
  const { rows } = await pool.query(
    `SELECT c.*, (SELECT count(*)::int FROM community_members m WHERE m.community_id = c.id AND m.status = 'active') AS members,
            (SELECT count(*)::int FROM community_members m WHERE m.community_id = c.id AND m.status = 'pending') AS pending,
            (SELECT count(*)::int FROM community_posts p WHERE p.community_id = c.id) AS posts
       FROM communities c WHERE c.tenant_id = $1 ORDER BY c.created_at`,
    [tenantId],
  );
  return rows;
}

async function get(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM communities WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function uniqueSlug(base, exceptId = null) {
  const slug = u.slugify(base);
  for (let i = 0; i < 20; i++) {
    const s = i ? `${slug}-${Math.random().toString(36).slice(2, 6)}` : slug;
    const { rows } = await pool.query(
      `SELECT 1 FROM communities WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)`,
      [s, exceptId],
    );
    if (!rows.length) return s;
  }
  return `${slug}-${Date.now()}`;
}

async function save(tenantId, b, id = null) {
  const cur = id ? await get(tenantId, id) : null;
  if (id && !cur) throw httpError(404, 'Community not found');
  const f = {
    name: u.text(b.name ?? cur?.name, 120),
    description: u.text(b.description ?? cur?.description, 4000),
    color: /^#[0-9a-f]{6}$/i.test(b.color || '')
      ? b.color
      : cur?.color || '#b8892f',
    join_policy: ['open', 'approval', 'paid'].includes(b.join_policy)
      ? b.join_policy
      : cur?.join_policy || 'open',
    price:
      b.price !== undefined
        ? Math.max(0, Math.round(Number(b.price) || 0))
        : Number(cur?.price || 0),
    currency: /^[a-z]{3}$/i.test(b.currency || '')
      ? b.currency.toLowerCase()
      : cur?.currency || 'pkr',
    level_names: JSON.stringify(
      Array.isArray(b.level_names)
        ? b.level_names.slice(0, 9).map((n) => u.text(n, 40))
        : cur?.level_names || [],
    ),
    active:
      b.active !== undefined ? Boolean(b.active) : cur ? cur.active : true,
  };
  if (!f.name) throw httpError(400, 'Name is required');
  if (f.join_policy === 'paid' && f.price <= 0)
    throw httpError(400, 'Set a price for a paid community');
  if (cur) {
    const slug =
      b.slug !== undefined && u.slugify(b.slug) !== cur.slug
        ? await uniqueSlug(b.slug, id)
        : cur.slug;
    const keys = Object.keys(f);
    await pool.query(
      `UPDATE communities SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, slug = $${keys.length + 3}
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, ...Object.values(f), slug],
    );
    return get(tenantId, id);
  }
  const slug = await uniqueSlug(b.slug || f.name);
  const keys = Object.keys(f);
  const { rows } = await pool.query(
    `INSERT INTO communities (tenant_id, slug, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
    [tenantId, slug, ...Object.values(f)],
  );
  for (const [i, name] of ['General', 'Introductions', 'Wins'].entries())
    await pool.query(
      `INSERT INTO community_spaces (community_id, name, position) VALUES ($1,$2,$3)`,
      [rows[0].id, name, i],
    );
  return get(tenantId, rows[0].id);
}

async function spaces(communityId) {
  const { rows } = await pool.query(
    `SELECT * FROM community_spaces WHERE community_id = $1 ORDER BY position, name`,
    [communityId],
  );
  return rows;
}

async function saveSpaces(tenantId, communityId, list) {
  if (!(await get(tenantId, communityId)))
    throw httpError(404, 'Community not found');
  const items = (Array.isArray(list) ? list : [])
    .map((s, i) => ({
      id: isId(s.id) ? s.id : null,
      name: u.text(s.name, 60),
      admin_only: Boolean(s.admin_only),
      position: i,
    }))
    .filter((s) => s.name);
  if (!items.length) throw httpError(400, 'Keep at least one space');
  const keep = items.filter((s) => s.id).map((s) => s.id);
  await pool.query(
    `DELETE FROM community_spaces WHERE community_id = $1 AND NOT (id = ANY($2::uuid[]))`,
    [communityId, keep],
  );
  for (const s of items) {
    if (s.id)
      await pool.query(
        `UPDATE community_spaces SET name = $3, admin_only = $4, position = $5 WHERE community_id = $1 AND id = $2`,
        [communityId, s.id, s.name, s.admin_only, s.position],
      );
    else
      await pool.query(
        `INSERT INTO community_spaces (community_id, name, admin_only, position) VALUES ($1,$2,$3,$4)`,
        [communityId, s.name, s.admin_only, s.position],
      );
  }
  return spaces(communityId);
}

async function members(tenantId, communityId, { status, q } = {}) {
  const params = [tenantId, communityId];
  let f = '';
  if (['active', 'pending', 'awaiting_payment', 'banned'].includes(status)) {
    params.push(status);
    f += ` AND m.status = $${params.length}`;
  }
  if (q) {
    params.push(`%${String(q).toLowerCase()}%`);
    f += ` AND (lower(m.name) LIKE $${params.length} OR lower(m.email) LIKE $${params.length})`;
  }
  const { rows } = await pool.query(
    `SELECT m.id, m.email, m.name, m.role, m.status, m.points, m.joined_at, m.last_seen_at
       FROM community_members m WHERE m.tenant_id = $1 AND m.community_id = $2 ${f}
      ORDER BY m.status = 'pending' DESC, m.points DESC, m.joined_at LIMIT 1000`,
    params,
  );
  return rows.map((m) => ({ ...m, ...u.levelFor(m.points) }));
}

async function updateMember(tenantId, communityId, memberId, b) {
  const { rows } = await pool.query(
    `SELECT * FROM community_members WHERE tenant_id = $1 AND community_id = $2 AND id = $3`,
    [tenantId, communityId, memberId],
  );
  const m = rows[0];
  if (!m) throw httpError(404, 'Member not found');
  const role = ['member', 'moderator', 'admin'].includes(b.role)
    ? b.role
    : m.role;
  const status = ['active', 'pending', 'banned'].includes(b.status)
    ? b.status
    : m.status;
  await pool.query(
    `UPDATE community_members SET role = $2, status = $3 WHERE id = $1`,
    [m.id, role, status],
  );
  if (status === 'banned')
    await pool.query(`DELETE FROM community_sessions WHERE member_id = $1`, [
      m.id,
    ]);
  if (m.status !== 'active' && status === 'active')
    await sendLoginLink(m.id, 'approved').catch(() => {});
  return { ...m, role, status };
}

/** Adds people by email (staff invite); they get a sign-in link. */
async function invite(tenantId, communityId, emails) {
  const c = await get(tenantId, communityId);
  if (!c) throw httpError(404, 'Community not found');
  let added = 0;
  for (const raw of (Array.isArray(emails)
    ? emails
    : String(emails || '').split(/[\s,;]+/)
  ).slice(0, 500)) {
    const email = String(raw).trim().toLowerCase();
    if (!EMAIL.test(email)) continue;
    const { rows } = await pool.query(
      `INSERT INTO community_members (community_id, tenant_id, email, status) VALUES ($1,$2,$3,'active')
       ON CONFLICT (community_id, email) DO UPDATE SET status = CASE WHEN community_members.status = 'banned' THEN 'banned' ELSE 'active' END
       RETURNING id, status`,
      [c.id, tenantId, email],
    );
    if (rows[0].status === 'active') {
      added++;
      await sendLoginLink(rows[0].id, 'invited').catch((err) =>
        logger.warn({ err: err.message }, 'community_invite_email_failed'),
      );
    }
  }
  return { added };
}

// ── Member sign-in ───────────────────────────────────────────────────────────
async function bySlug(slug) {
  const { rows } = await pool.query(
    `SELECT c.*, t.company_name FROM communities c JOIN tenants t ON t.id = c.tenant_id WHERE c.slug = $1 AND c.active`,
    [String(slug || '').toLowerCase()],
  );
  return rows[0] || null;
}

function portalUrl(c, query = '') {
  return `${publicAppUrl() || ''}/community/${c.slug}${query}`;
}

async function sendLoginLink(memberId, reason = 'login') {
  const { rows } = await pool.query(
    `SELECT m.*, c.slug, c.name AS community_name, c.tenant_id FROM community_members m JOIN communities c ON c.id = m.community_id WHERE m.id = $1`,
    [memberId],
  );
  const m = rows[0];
  if (!m || m.status !== 'active') return false;
  const token = u.newToken();
  await pool.query(
    `INSERT INTO community_logins (token_hash, member_id, expires_at) VALUES ($1,$2,NOW() + interval '30 minutes')`,
    [u.hashToken(token), m.id],
  );
  const link = portalUrl({ slug: m.slug }, `?login=${token}`);
  const intro = {
    login: 'Use this link to sign in.',
    invited: 'You have been invited to join.',
    approved: 'Your request to join was approved.',
    paid: 'Thank you for your payment. You are in!',
  }[reason];
  const { sendWorkspaceEmail } = require('../services/email.service');
  const esc = (s) =>
    String(s).replace(
      /[&<>"]/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch],
    );
  await sendWorkspaceEmail({
    tenantId: m.tenant_id,
    to: m.email,
    subject: `${reason === 'login' ? 'Sign in to' : 'Welcome to'} ${m.community_name}`,
    fromName: m.community_name,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:520px">
      <h2 style="margin:0 0 8px">${esc(m.community_name)}</h2><p>${esc(intro)}</p>
      <p><a href="${esc(link)}" style="display:inline-block;background:#1f2937;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Open the community</a></p>
      <p style="font-size:12px;color:#6b7280">This link works once and expires in 30 minutes.</p></div>`,
    text: `${m.community_name}\n${intro}\n${link}\n(This link works once and expires in 30 minutes.)`,
  });
  return true;
}

/**
 * Someone enters their email on the portal. Existing active members get a
 * sign-in link; new people join according to the policy.
 * Returns { status, pay_url? } — the response never says whether an email is already a member.
 */
async function requestAccess(slug, body = {}) {
  const c = await bySlug(slug);
  if (!c) throw httpError(404, 'Community not found');
  const email = String(body.email || '')
    .trim()
    .toLowerCase();
  if (!EMAIL.test(email)) throw httpError(400, 'Enter a valid email address');
  const name = u.text(body.name, 80);
  const { rows } = await pool.query(
    `SELECT * FROM community_members WHERE community_id = $1 AND email = $2`,
    [c.id, email],
  );
  let m = rows[0];
  if (m?.status === 'banned') return { status: 'sent' };
  if (m?.status === 'active') {
    await sendLoginLink(m.id, 'login');
    return { status: 'sent' };
  }
  if (!m) {
    const status =
      c.join_policy === 'open'
        ? 'active'
        : c.join_policy === 'approval'
          ? 'pending'
          : 'awaiting_payment';
    ({
      rows: [m],
    } = await pool.query(
      `INSERT INTO community_members (community_id, tenant_id, email, name, status) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [c.id, c.tenant_id, email, name, status],
    ));
  }
  if (m.status === 'active') {
    await sendLoginLink(m.id, 'invited');
    return { status: 'sent' };
  }
  if (m.status === 'pending') return { status: 'pending' };
  // Paid: one invoice per person; the payment webhook activates them.
  const pay = require('../payments/service');
  let inv = m.invoice_id
    ? await pay.getDocument(c.tenant_id, m.invoice_id).catch(() => null)
    : null;
  if (!inv || inv.status === 'void') {
    inv = await pay.createDocument(
      c.tenant_id,
      {
        customer_name: name || email,
        customer_email: email,
        currency: c.currency,
        title: `${c.name} membership`,
        line_items: [
          {
            description: `Membership: ${c.name}`,
            quantity: 1,
            unit_price: Number(c.price),
          },
        ],
      },
      { kind: 'invoice', by: 'community' },
    );
    await pool.query(
      `UPDATE community_members SET invoice_id = $2 WHERE id = $1`,
      [m.id, inv.id],
    );
  }
  return { status: 'payment_required', pay_url: inv.public_url };
}

/** Payment hook: a membership invoice was paid. */
async function onPaymentEvent(tenantId, tx) {
  if (!tx?.invoice_id || tx.status !== 'succeeded') return;
  const { rows } = await pool.query(
    `UPDATE community_members SET status = 'active' WHERE tenant_id = $1 AND invoice_id = $2 AND status = 'awaiting_payment' RETURNING id`,
    [tenantId, tx.invoice_id],
  );
  for (const r of rows) await sendLoginLink(r.id, 'paid').catch(() => {});
}

async function verifyLogin(slug, token) {
  const c = await bySlug(slug);
  if (!c) throw httpError(404, 'Community not found');
  const { rows } = await pool.query(
    `UPDATE community_logins l SET used_at = NOW() FROM community_members m
      WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > NOW() AND m.id = l.member_id
        AND m.community_id = $2 AND m.status = 'active'
     RETURNING m.id`,
    [u.hashToken(token), c.id],
  );
  if (!rows[0])
    throw httpError(
      401,
      'This sign-in link has expired or was already used. Ask for a new one.',
    );
  const session = u.newToken();
  await pool.query(
    `INSERT INTO community_sessions (token_hash, member_id, expires_at) VALUES ($1,$2,NOW() + interval '30 days')`,
    [u.hashToken(session), rows[0].id],
  );
  return { session };
}

/** The signed-in member for a portal request, or null. */
async function memberFromSession(slug, token) {
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT m.*, c.id AS cid FROM community_sessions s JOIN community_members m ON m.id = s.member_id
       JOIN communities c ON c.id = m.community_id
      WHERE s.token_hash = $1 AND s.expires_at > NOW() AND c.slug = $2 AND c.active AND m.status = 'active'`,
    [u.hashToken(token), String(slug || '').toLowerCase()],
  );
  const m = rows[0];
  if (
    m &&
    (!m.last_seen_at || Date.now() - new Date(m.last_seen_at) > 5 * 60_000)
  )
    pool
      .query(
        `UPDATE community_members SET last_seen_at = NOW() WHERE id = $1`,
        [m.id],
      )
      .catch(() => {});
  return m || null;
}

async function signOut(token) {
  await pool.query(`DELETE FROM community_sessions WHERE token_hash = $1`, [
    u.hashToken(token),
  ]);
}

// ── Feed ─────────────────────────────────────────────────────────────────────
const isMod = (m) => m && ['admin', 'moderator'].includes(m.role);

async function feed(
  communityId,
  viewerId,
  { spaceId, before, limit = 20 } = {},
) {
  const params = [communityId, viewerId || null];
  let f = '';
  if (isId(spaceId)) {
    params.push(spaceId);
    f += ` AND p.space_id = $${params.length}`;
  }
  if (before) {
    params.push(new Date(before));
    f += ` AND p.last_activity_at < $${params.length} AND NOT p.pinned`;
  }
  params.push(Math.min(50, Number(limit) || 20));
  const { rows } = await pool.query(
    `SELECT p.id, p.space_id, p.title, p.body, p.link_url, p.pinned, p.likes, p.comments, p.created_at, p.last_activity_at,
            p.member_id, COALESCE(m.name, NULLIF(split_part(m.email,'@',1),''), p.staff_name, 'Admin') AS author,
            m.points AS author_points, (p.staff_name IS NOT NULL OR m.role IN ('admin','moderator')) AS author_staff,
            s.name AS space_name,
            EXISTS (SELECT 1 FROM community_likes l WHERE l.member_id = $2 AND l.target = 'post' AND l.target_id = p.id) AS liked
       FROM community_posts p LEFT JOIN community_members m ON m.id = p.member_id
       LEFT JOIN community_spaces s ON s.id = p.space_id
      WHERE p.community_id = $1 ${f}
      ORDER BY ${before ? '' : 'p.pinned DESC,'} p.last_activity_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map((p) => ({
    ...p,
    author_level:
      p.author_points != null ? u.levelFor(p.author_points).level : null,
  }));
}

async function comments(postId, viewerId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.parent_id, c.body, c.likes, c.created_at, c.member_id,
            COALESCE(m.name, NULLIF(split_part(m.email,'@',1),''), c.staff_name, 'Admin') AS author,
            (c.staff_name IS NOT NULL OR m.role IN ('admin','moderator')) AS author_staff, m.points AS author_points,
            EXISTS (SELECT 1 FROM community_likes l WHERE l.member_id = $2 AND l.target = 'comment' AND l.target_id = c.id) AS liked
       FROM community_comments c LEFT JOIN community_members m ON m.id = c.member_id
      WHERE c.post_id = $1 ORDER BY c.created_at LIMIT 500`,
    [postId, viewerId || null],
  );
  return rows.map((c) => ({
    ...c,
    author_level:
      c.author_points != null ? u.levelFor(c.author_points).level : null,
  }));
}

async function postIn(communityId, postId) {
  if (!isId(postId)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM community_posts WHERE community_id = $1 AND id = $2`,
    [communityId, postId],
  );
  return rows[0] || null;
}

async function createPost(communityId, author, b) {
  const body = u.text(b.body, 10000);
  const title = u.text(b.title, 200);
  if (!body) throw httpError(400, 'Write something first');
  let spaceId = isId(b.space_id) ? b.space_id : null;
  if (spaceId) {
    const { rows } = await pool.query(
      `SELECT admin_only FROM community_spaces WHERE community_id = $1 AND id = $2`,
      [communityId, spaceId],
    );
    if (!rows[0]) spaceId = null;
    else if (rows[0].admin_only && !author.staff && !isMod(author.member))
      throw httpError(403, 'Only admins can post in this space');
  }
  const link = /^https:\/\//i.test(b.link_url || '')
    ? u.text(b.link_url, 500)
    : '';
  const { rows } = await pool.query(
    `INSERT INTO community_posts (community_id, space_id, member_id, staff_name, title, body, link_url, pinned)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [
      communityId,
      spaceId,
      author.member?.id || null,
      author.staff || null,
      title,
      body,
      link,
      Boolean(b.pinned && (author.staff || isMod(author.member))),
    ],
  );
  return rows[0];
}

async function addComment(communityId, postId, author, b) {
  const post = await postIn(communityId, postId);
  if (!post) throw httpError(404, 'Post not found');
  const body = u.text(b.body, 4000);
  if (!body) throw httpError(400, 'Write a comment first');
  let parent = null;
  if (isId(b.parent_id)) {
    const { rows } = await pool.query(
      `SELECT id, parent_id FROM community_comments WHERE post_id = $1 AND id = $2`,
      [postId, b.parent_id],
    );
    if (rows[0]) parent = rows[0].parent_id || rows[0].id; // one level of replies
  }
  const { rows } = await pool.query(
    `INSERT INTO community_comments (post_id, parent_id, member_id, staff_name, body) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [postId, parent, author.member?.id || null, author.staff || null, body],
  );
  await pool.query(
    `UPDATE community_posts SET comments = comments + 1, last_activity_at = NOW() WHERE id = $1`,
    [postId],
  );
  return rows[0];
}

/** Likes or unlikes. The author gains or loses one point (not for liking yourself). */
async function toggleLike(communityId, member, target, targetId) {
  if (!['post', 'comment'].includes(target) || !isId(targetId))
    throw httpError(400, 'Bad request');
  const table = target === 'post' ? 'community_posts' : 'community_comments';
  const { rows: t } = await pool.query(
    target === 'post'
      ? `SELECT id, member_id FROM community_posts WHERE community_id = $1 AND id = $2`
      : `SELECT c.id, c.member_id FROM community_comments c JOIN community_posts p ON p.id = c.post_id WHERE p.community_id = $1 AND c.id = $2`,
    [communityId, targetId],
  );
  if (!t[0]) throw httpError(404, 'Not found');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const del = await client.query(
      `DELETE FROM community_likes WHERE member_id = $1 AND target = $2 AND target_id = $3`,
      [member.id, target, targetId],
    );
    const liked = del.rowCount === 0;
    if (liked)
      await client.query(
        `INSERT INTO community_likes (member_id, target, target_id) VALUES ($1,$2,$3)`,
        [member.id, target, targetId],
      );
    const d = liked ? 1 : -1;
    const { rows } = await client.query(
      `UPDATE ${table} SET likes = GREATEST(0, likes + $2) WHERE id = $1 RETURNING likes`,
      [targetId, d],
    );
    if (t[0].member_id && t[0].member_id !== member.id)
      await client.query(
        `UPDATE community_members SET points = GREATEST(0, points + $2) WHERE id = $1`,
        [t[0].member_id, d],
      );
    await client.query('COMMIT');
    return { liked, likes: rows[0].likes };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Deletes a post or comment: its author, a moderator, or staff. */
async function remove(communityId, actor, target, id) {
  if (target === 'post') {
    const p = await postIn(communityId, id);
    if (!p) throw httpError(404, 'Post not found');
    if (
      !actor.staff &&
      !isMod(actor.member) &&
      p.member_id !== actor.member?.id
    )
      throw httpError(403, 'You can only delete your own posts');
    await pool.query(
      `DELETE FROM community_likes WHERE target = 'post' AND target_id = $1`,
      [id],
    );
    await pool.query(`DELETE FROM community_posts WHERE id = $1`, [id]);
    return;
  }
  const { rows } = await pool.query(
    `SELECT c.* FROM community_comments c JOIN community_posts p ON p.id = c.post_id WHERE p.community_id = $1 AND c.id = $2`,
    [communityId, id],
  );
  const c = rows[0];
  if (!c) throw httpError(404, 'Comment not found');
  if (!actor.staff && !isMod(actor.member) && c.member_id !== actor.member?.id)
    throw httpError(403, 'You can only delete your own comments');
  const { rowCount } = await pool.query(
    `DELETE FROM community_comments WHERE id = $1 OR parent_id = $1`,
    [id],
  );
  await pool.query(
    `UPDATE community_posts SET comments = GREATEST(0, comments - $2) WHERE id = $1`,
    [c.post_id, rowCount],
  );
}

async function setPinned(communityId, postId, pinned) {
  const { rowCount } = await pool.query(
    `UPDATE community_posts SET pinned = $3 WHERE community_id = $1 AND id = $2`,
    [communityId, postId, Boolean(pinned)],
  );
  if (!rowCount) throw httpError(404, 'Post not found');
}

async function leaderboard(communityId, limit = 30) {
  const { rows } = await pool.query(
    `SELECT id, COALESCE(NULLIF(name,''), split_part(email,'@',1)) AS name, points, role
       FROM community_members WHERE community_id = $1 AND status = 'active' ORDER BY points DESC, joined_at LIMIT $2`,
    [communityId, limit],
  );
  return rows.map((m, i) => ({ rank: i + 1, ...m, ...u.levelFor(m.points) }));
}

// ── Classroom ────────────────────────────────────────────────────────────────
async function courses(
  communityId,
  { memberId = null, includeDrafts = false } = {},
) {
  const { rows } = await pool.query(
    `SELECT c.*,
       (SELECT count(*)::int FROM community_lessons l JOIN community_modules mo ON mo.id = l.module_id WHERE mo.course_id = c.id AND l.published) AS lessons,
       (SELECT count(*)::int FROM community_progress pr JOIN community_lessons l ON l.id = pr.lesson_id
          JOIN community_modules mo ON mo.id = l.module_id WHERE mo.course_id = c.id AND pr.member_id = $2 AND l.published) AS done
       FROM community_courses c WHERE c.community_id = $1 AND ($3 OR c.published) ORDER BY c.position, c.title`,
    [communityId, memberId, includeDrafts],
  );
  return rows;
}

async function courseTree(
  communityId,
  courseId,
  { memberId = null, includeDrafts = false } = {},
) {
  if (!isId(courseId)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM community_courses WHERE community_id = $1 AND id = $2 AND ($3 OR published)`,
    [communityId, courseId, includeDrafts],
  );
  const course = rows[0];
  if (!course) return null;
  const { rows: mods } = await pool.query(
    `SELECT mo.id, mo.title, mo.position,
       COALESCE((SELECT json_agg(json_build_object('id', l.id, 'title', l.title, 'published', l.published, 'position', l.position,
          'done', EXISTS (SELECT 1 FROM community_progress pr WHERE pr.lesson_id = l.id AND pr.member_id = $2)) ORDER BY l.position, l.title)
          FROM community_lessons l WHERE l.module_id = mo.id AND ($3 OR l.published)), '[]') AS lessons
       FROM community_modules mo WHERE mo.course_id = $1 ORDER BY mo.position, mo.title`,
    [course.id, memberId, includeDrafts],
  );
  return { ...course, modules: mods };
}

async function lesson(communityId, lessonId, { includeDrafts = false } = {}) {
  if (!isId(lessonId)) return null;
  const { rows } = await pool.query(
    `SELECT l.*, mo.course_id, c.min_level FROM community_lessons l JOIN community_modules mo ON mo.id = l.module_id
       JOIN community_courses c ON c.id = mo.course_id
      WHERE c.community_id = $1 AND l.id = $2 AND ($3 OR (l.published AND c.published))`,
    [communityId, lessonId, includeDrafts],
  );
  const l = rows[0];
  return l ? { ...l, embed: u.videoEmbed(l.video_url) } : null;
}

async function setProgress(member, lessonId, done) {
  if (done)
    await pool.query(
      `INSERT INTO community_progress (member_id, lesson_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [member.id, lessonId],
    );
  else
    await pool.query(
      `DELETE FROM community_progress WHERE member_id = $1 AND lesson_id = $2`,
      [member.id, lessonId],
    );
}

async function saveCourse(communityId, b, id = null) {
  const f = {
    title: u.text(b.title, 160),
    description: u.text(b.description, 4000),
    min_level: Math.min(9, Math.max(1, Math.round(Number(b.min_level) || 1))),
    published: Boolean(b.published),
    position: Math.round(Number(b.position) || 0),
  };
  if (!f.title) throw httpError(400, 'Course title is required');
  if (id) {
    const { rowCount } = await pool.query(
      `UPDATE community_courses SET title=$3, description=$4, min_level=$5, published=$6, position=$7 WHERE community_id = $1 AND id = $2`,
      [communityId, id, ...Object.values(f)],
    );
    if (!rowCount) throw httpError(404, 'Course not found');
    return { id, ...f };
  }
  const { rows } = await pool.query(
    `INSERT INTO community_courses (community_id, title, description, min_level, published, position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [communityId, ...Object.values(f)],
  );
  return rows[0];
}

async function deleteCourse(communityId, id) {
  await pool.query(
    `DELETE FROM community_courses WHERE community_id = $1 AND id = $2`,
    [communityId, id],
  );
}

async function saveModule(communityId, courseId, b, id = null) {
  const { rows: c } = await pool.query(
    `SELECT 1 FROM community_courses WHERE community_id = $1 AND id = $2`,
    [communityId, courseId],
  );
  if (!c.length) throw httpError(404, 'Course not found');
  const title = u.text(b.title, 160);
  if (!title) throw httpError(400, 'Module title is required');
  if (id) {
    await pool.query(
      `UPDATE community_modules SET title = $3, position = $4 WHERE course_id = $1 AND id = $2`,
      [courseId, id, title, Math.round(Number(b.position) || 0)],
    );
    return { id, title };
  }
  const { rows } = await pool.query(
    `INSERT INTO community_modules (course_id, title, position)
     VALUES ($1,$2,(SELECT COALESCE(max(position),0)+1 FROM community_modules WHERE course_id = $1)) RETURNING *`,
    [courseId, title],
  );
  return rows[0];
}

async function deleteModule(communityId, id) {
  await pool.query(
    `DELETE FROM community_modules mo USING community_courses c WHERE mo.id = $2 AND c.id = mo.course_id AND c.community_id = $1`,
    [communityId, id],
  );
}

async function saveLesson(communityId, moduleId, b, id = null) {
  const { rows: m } = await pool.query(
    `SELECT mo.id FROM community_modules mo JOIN community_courses c ON c.id = mo.course_id WHERE c.community_id = $1 AND mo.id = $2`,
    [communityId, moduleId],
  );
  if (!m.length) throw httpError(404, 'Module not found');
  const video = u.text(b.video_url, 500);
  if (video && !u.videoEmbed(video))
    throw httpError(
      400,
      'Use a YouTube, Vimeo or Loom link, or a direct .mp4 link',
    );
  const resources = (Array.isArray(b.resources) ? b.resources : [])
    .slice(0, 20)
    .map((r) => ({ title: u.text(r.title, 120), url: u.text(r.url, 500) }))
    .filter((r) => r.title && /^https:\/\//i.test(r.url));
  const f = [
    u.text(b.title, 200),
    u.text(b.body, 50000),
    video,
    JSON.stringify(resources),
    b.published !== false,
    Math.round(Number(b.position) || 0),
  ];
  if (!f[0]) throw httpError(400, 'Lesson title is required');
  if (id) {
    await pool.query(
      `UPDATE community_lessons SET title=$3, body=$4, video_url=$5, resources=$6, published=$7, position=$8 WHERE module_id = $1 AND id = $2`,
      [moduleId, id, ...f],
    );
    return { id };
  }
  const { rows } = await pool.query(
    `INSERT INTO community_lessons (module_id, title, body, video_url, resources, published, position)
     VALUES ($1,$2,$3,$4,$5,$6,(SELECT COALESCE(max(position),0)+1 FROM community_lessons WHERE module_id = $1)) RETURNING *`,
    [moduleId, ...f.slice(0, 5)],
  );
  return rows[0];
}

async function deleteLesson(communityId, id) {
  await pool.query(
    `DELETE FROM community_lessons l USING community_modules mo, community_courses c
      WHERE l.id = $2 AND mo.id = l.module_id AND c.id = mo.course_id AND c.community_id = $1`,
    [communityId, id],
  );
}

module.exports = {
  httpError,
  isId,
  list,
  get,
  save,
  spaces,
  saveSpaces,
  members,
  updateMember,
  invite,
  bySlug,
  portalUrl,
  sendLoginLink,
  requestAccess,
  onPaymentEvent,
  verifyLogin,
  memberFromSession,
  signOut,
  isMod,
  feed,
  comments,
  postIn,
  createPost,
  addComment,
  toggleLike,
  remove,
  setPinned,
  leaderboard,
  courses,
  courseTree,
  lesson,
  setProgress,
  saveCourse,
  deleteCourse,
  saveModule,
  deleteModule,
  saveLesson,
  deleteLesson,
};
