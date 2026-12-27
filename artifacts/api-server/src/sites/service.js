'use strict';

/**
 * sites/service.js — websites and funnels.
 *
 *   sites             name, public link name (slug), website | funnel, theme, SEO, published
 *   site_pages        ordered pages: path, title, draft blocks, published blocks
 *   site_submissions  form entries (also saved as contacts)
 *   site_page_views   daily view counts per page
 *
 * Editing changes the draft; Publish copies every page's draft to what visitors see.
 * Drafts can be previewed with a signed link that expires after 2 hours.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const events = require('../lib/events');
const { cleanBlocks } = require('./blocks');
const { TEMPLATES } = require('./templates');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const text = (v, max = 200) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const FONTS = ['system', 'serif', 'rounded', 'mono'];
const RESERVED = new Set(['assets', 'api', 'admin', 'new', 'preview']);

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `CREATE TABLE IF NOT EXISTS sites (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id    UUID NOT NULL,
           name         TEXT NOT NULL,
           slug         TEXT NOT NULL UNIQUE,
           kind         TEXT NOT NULL DEFAULT 'website' CHECK (kind IN ('website','funnel')),
           theme        JSONB NOT NULL DEFAULT '{}',
           seo          JSONB NOT NULL DEFAULT '{}',
           published    BOOLEAN NOT NULL DEFAULT false,
           published_at TIMESTAMPTZ,
           created_by   UUID,
           created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_sites_tenant ON sites (tenant_id);
         CREATE TABLE IF NOT EXISTS site_pages (
           id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           site_id          UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
           title            TEXT NOT NULL,
           path             TEXT NOT NULL DEFAULT '',
           position         INTEGER NOT NULL DEFAULT 0,
           blocks           JSONB NOT NULL DEFAULT '[]',
           published_blocks JSONB,
           seo              JSONB NOT NULL DEFAULT '{}',
           updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           UNIQUE (site_id, path)
         );
         CREATE TABLE IF NOT EXISTS site_submissions (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           site_id    UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
           page_id    UUID,
           form_name  TEXT NOT NULL DEFAULT '',
           data       JSONB NOT NULL DEFAULT '{}',
           visitor_id UUID,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_site_subs ON site_submissions (site_id, created_at DESC);
         CREATE TABLE IF NOT EXISTS site_page_views (
           page_id UUID NOT NULL REFERENCES site_pages(id) ON DELETE CASCADE,
           day     DATE NOT NULL,
           views   INTEGER NOT NULL DEFAULT 0,
           PRIMARY KEY (page_id, day)
         );`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function slugify(s) {
  return (
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'site'
  );
}

/** '' is the home page; anything else becomes a URL-safe path. */
const cleanPath = (p) => (String(p ?? '').trim() === '' ? '' : slugify(p));

function cleanTheme(t = {}, cur = {}) {
  const color = /^#[0-9a-f]{6}$/i.test(t.color || '')
    ? t.color
    : cur.color || '#b8892f';
  return {
    color,
    font: FONTS.includes(t.font) ? t.font : cur.font || 'system',
    mode: ['light', 'dark'].includes(t.mode) ? t.mode : cur.mode || 'light',
  };
}

const cleanSeo = (s = {}, cur = {}) => ({
  title: s.title !== undefined ? text(s.title, 120) : cur.title || '',
  description:
    s.description !== undefined
      ? text(s.description, 300)
      : cur.description || '',
});

async function uniqueSlug(base, exceptId = null) {
  let slug = slugify(base);
  if (RESERVED.has(slug)) slug = `${slug}-site`;
  for (let i = 0; i < 50; i += 1) {
    const candidate = i ? `${slug}-${i + 1}` : slug;
    const { rows } = await pool.query(
      `SELECT id FROM sites WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)`,
      [candidate, exceptId],
    );
    if (!rows.length) return candidate;
  }
  return `${slug}-${crypto.randomBytes(3).toString('hex')}`;
}

/** Puts the site name into a template's text. */
function fill(value, name) {
  if (typeof value === 'string') return value.replace(/\{\{name\}\}/g, name);
  if (Array.isArray(value)) return value.map((v) => fill(v, name));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, fill(v, name)]),
    );
  return value;
}

// ── Sites ────────────────────────────────────────────────────────────────────
async function list(tenantId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.slug, s.kind, s.published, s.published_at, s.updated_at,
            (SELECT count(*)::int FROM site_pages p WHERE p.site_id = s.id) AS pages,
            (SELECT COALESCE(SUM(v.views), 0)::int FROM site_page_views v JOIN site_pages p ON p.id = v.page_id WHERE p.site_id = s.id AND v.day > CURRENT_DATE - 30) AS views_30d,
            (SELECT count(*)::int FROM site_submissions x WHERE x.site_id = s.id) AS submissions
       FROM sites s WHERE s.tenant_id = $1 ORDER BY s.updated_at DESC`,
    [tenantId],
  );
  return rows;
}

async function siteRow(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM sites WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function get(tenantId, id) {
  const s = await siteRow(tenantId, id);
  if (!s) throw httpError(404, 'Site not found');
  const { rows } = await pool.query(
    `SELECT id, title, path, position, blocks, seo, updated_at, (published_blocks IS NOT NULL AND published_blocks::text <> blocks::text) AS has_changes
       FROM site_pages WHERE site_id = $1 ORDER BY position, title`,
    [id],
  );
  return {
    ...s,
    pages: rows,
    has_unpublished:
      rows.some((p) => p.has_changes) || (!s.published && rows.length > 0),
  };
}

async function create(tenantId, agentId, b) {
  await ensureSchema();
  const tpl = TEMPLATES[b.template] || TEMPLATES.blank;
  const name = text(b.name, 80) || tpl.label;
  const slug = await uniqueSlug(b.slug || name);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO sites (tenant_id, name, slug, kind, theme, seo, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [
        tenantId,
        name,
        slug,
        tpl.kind,
        JSON.stringify(cleanTheme(b.theme)),
        JSON.stringify({ title: name, description: '' }),
        agentId || null,
      ],
    );
    for (const [i, p] of tpl.pages.entries())
      await client.query(
        `INSERT INTO site_pages (site_id, title, path, position, blocks) VALUES ($1,$2,$3,$4,$5)`,
        [
          rows[0].id,
          p.title,
          p.path,
          i,
          JSON.stringify(cleanBlocks(fill(p.blocks, name))),
        ],
      );
    await client.query('COMMIT');
    return get(tenantId, rows[0].id);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function update(tenantId, id, b) {
  const s = await siteRow(tenantId, id);
  if (!s) throw httpError(404, 'Site not found');
  const name = b.name !== undefined ? text(b.name, 80) || s.name : s.name;
  let slug = s.slug;
  if (b.slug !== undefined && slugify(b.slug) !== s.slug) {
    const want = slugify(b.slug);
    if (RESERVED.has(want)) throw httpError(400, 'That link name is reserved');
    const { rows } = await pool.query(
      `SELECT 1 FROM sites WHERE slug = $1 AND id <> $2`,
      [want, id],
    );
    if (rows.length)
      throw httpError(409, 'That link name is taken. Try another.');
    slug = want;
  }
  const kind = ['website', 'funnel'].includes(b.kind) ? b.kind : s.kind;
  await pool.query(
    `UPDATE sites SET name = $2, slug = $3, kind = $4, theme = $5, seo = $6, updated_at = NOW() WHERE id = $1`,
    [
      id,
      name,
      slug,
      kind,
      JSON.stringify(cleanTheme(b.theme || {}, s.theme)),
      JSON.stringify(cleanSeo(b.seo || {}, s.seo)),
    ],
  );
  return get(tenantId, id);
}

async function remove(tenantId, id) {
  if (!isId(id)) throw httpError(404, 'Site not found');
  const { rowCount } = await pool.query(
    `DELETE FROM sites WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'Site not found');
}

async function setPublished(tenantId, id, published) {
  const s = await siteRow(tenantId, id);
  if (!s) throw httpError(404, 'Site not found');
  if (published) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM site_pages WHERE site_id = $1`,
      [id],
    );
    if (!rows[0].n) throw httpError(400, 'Add a page first');
    await pool.query(
      `UPDATE site_pages SET published_blocks = blocks WHERE site_id = $1`,
      [id],
    );
  }
  await pool.query(
    `UPDATE sites SET published = $2, published_at = CASE WHEN $2 THEN NOW() ELSE published_at END, updated_at = NOW() WHERE id = $1`,
    [id, Boolean(published)],
  );
  return get(tenantId, id);
}

// ── Pages ────────────────────────────────────────────────────────────────────
async function pageRow(tenantId, siteId, pageId) {
  if (!isId(pageId)) return null;
  const { rows } = await pool.query(
    `SELECT p.* FROM site_pages p JOIN sites s ON s.id = p.site_id WHERE s.tenant_id = $1 AND p.site_id = $2 AND p.id = $3`,
    [tenantId, siteId, pageId],
  );
  return rows[0] || null;
}

async function freePath(siteId, base, exceptId = null) {
  for (let i = 0; i < 50; i += 1) {
    const candidate = i ? `${base || 'page'}-${i + 1}` : base;
    const { rows } = await pool.query(
      `SELECT 1 FROM site_pages WHERE site_id = $1 AND path = $2 AND ($3::uuid IS NULL OR id <> $3)`,
      [siteId, candidate, exceptId],
    );
    if (!rows.length) return candidate;
  }
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}

async function addPage(tenantId, siteId, b) {
  const s = await siteRow(tenantId, siteId);
  if (!s) throw httpError(404, 'Site not found');
  const { rows: n } = await pool.query(
    `SELECT count(*)::int AS n FROM site_pages WHERE site_id = $1`,
    [siteId],
  );
  if (n[0].n >= 30) throw httpError(400, 'A site can have up to 30 pages');
  const title = text(b.title, 80) || 'New page';
  const path = await freePath(
    siteId,
    b.path !== undefined ? cleanPath(b.path) : slugify(title),
  );
  const blocks = cleanBlocks(
    b.blocks || [{ type: 'hero', data: { heading: title } }],
  );
  await pool.query(
    `INSERT INTO site_pages (site_id, title, path, position, blocks) VALUES ($1,$2,$3,(SELECT COALESCE(MAX(position),0)+1 FROM site_pages WHERE site_id = $1),$4)`,
    [siteId, title, path, JSON.stringify(blocks)],
  );
  await pool.query(`UPDATE sites SET updated_at = NOW() WHERE id = $1`, [
    siteId,
  ]);
  return get(tenantId, siteId);
}

async function updatePage(tenantId, siteId, pageId, b) {
  const p = await pageRow(tenantId, siteId, pageId);
  if (!p) throw httpError(404, 'Page not found');
  const title = b.title !== undefined ? text(b.title, 80) || p.title : p.title;
  let path = p.path;
  if (b.path !== undefined && cleanPath(b.path) !== p.path) {
    path = cleanPath(b.path);
    const { rows } = await pool.query(
      `SELECT 1 FROM site_pages WHERE site_id = $1 AND path = $2 AND id <> $3`,
      [siteId, path, pageId],
    );
    if (rows.length)
      throw httpError(
        409,
        path
          ? `Another page already uses /${path}`
          : 'Another page is already the home page',
      );
  }
  const blocks = b.blocks !== undefined ? cleanBlocks(b.blocks) : p.blocks;
  const seo = b.seo !== undefined ? cleanSeo(b.seo, p.seo) : p.seo;
  await pool.query(
    `UPDATE site_pages SET title = $2, path = $3, blocks = $4, seo = $5, updated_at = NOW() WHERE id = $1`,
    [pageId, title, path, JSON.stringify(blocks), JSON.stringify(seo)],
  );
  await pool.query(`UPDATE sites SET updated_at = NOW() WHERE id = $1`, [
    siteId,
  ]);
  return get(tenantId, siteId);
}

async function deletePage(tenantId, siteId, pageId) {
  const p = await pageRow(tenantId, siteId, pageId);
  if (!p) throw httpError(404, 'Page not found');
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM site_pages WHERE site_id = $1`,
    [siteId],
  );
  if (rows[0].n <= 1) throw httpError(400, 'A site needs at least one page');
  await pool.query(`DELETE FROM site_pages WHERE id = $1`, [pageId]);
  return get(tenantId, siteId);
}

async function reorderPages(tenantId, siteId, ids) {
  const s = await get(tenantId, siteId);
  const known = new Set(s.pages.map((p) => p.id));
  const order = (Array.isArray(ids) ? ids : []).filter((x) => known.has(x));
  if (order.length !== known.size) throw httpError(400, 'Send every page once');
  for (const [i, pid] of order.entries())
    await pool.query(`UPDATE site_pages SET position = $2 WHERE id = $1`, [
      pid,
      i,
    ]);
  return get(tenantId, siteId);
}

// ── Preview links ────────────────────────────────────────────────────────────
function previewSecret() {
  const s = process.env.JWT_SECRET || '';
  if (!s) throw new Error('JWT_SECRET is not set');
  return crypto.createHash('sha256').update(`site-preview:${s}`).digest();
}

function previewToken(siteId, now = Date.now()) {
  const exp = Math.floor(now / 1000) + 2 * 3600;
  const mac = crypto
    .createHmac('sha256', previewSecret())
    .update(`${siteId}.${exp}`)
    .digest('base64url');
  return `${exp}.${mac}`;
}

function verifyPreview(siteId, token, now = Date.now()) {
  const [exp, mac] = String(token || '').split('.');
  if (!exp || !mac || Number(exp) * 1000 < now) return false;
  const want = crypto
    .createHmac('sha256', previewSecret())
    .update(`${siteId}.${exp}`)
    .digest();
  const got = Buffer.from(mac, 'base64url');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// ── Public ───────────────────────────────────────────────────────────────────
async function publicPage(slug, path, { preview } = {}) {
  await ensureSchema();
  const { rows } = await pool.query(`SELECT * FROM sites WHERE slug = $1`, [
    String(slug || '').toLowerCase(),
  ]);
  const site = rows[0];
  if (!site) return null;
  const isPreview = Boolean(preview) && verifyPreview(site.id, preview);
  if (!site.published && !isPreview) return null;
  const { rows: pages } = await pool.query(
    `SELECT id, title, path, position, blocks, published_blocks, seo FROM site_pages WHERE site_id = $1 ORDER BY position, title`,
    [site.id],
  );
  const page = pages.find((p) => p.path === String(path || ''));
  if (!page) return { site, pages, page: null, isPreview };
  if (!isPreview && page.published_blocks == null)
    return { site, pages, page: null, isPreview };
  return {
    site,
    pages,
    page,
    blocks: isPreview ? page.blocks : page.published_blocks,
    isPreview,
  };
}

async function recordView(pageId) {
  await pool
    .query(
      `INSERT INTO site_page_views (page_id, day, views) VALUES ($1, CURRENT_DATE, 1) ON CONFLICT (page_id, day) DO UPDATE SET views = site_page_views.views + 1`,
      [pageId],
    )
    .catch(() => {});
}

/**
 * A visitor submits a form. Saves the entry, creates or updates the contact,
 * tags them and announces form.submitted for workflows.
 */
async function submit({ site, pages, page, blocks }, blockId, body) {
  const block = (blocks || []).find(
    (b) => b.id === blockId && b.type === 'form',
  );
  if (!block) throw httpError(400, 'This form no longer exists');
  const data = {};
  for (const f of block.data.fields)
    data[f] = text(body?.[f], f === 'message' ? 5000 : 200);
  data.email = data.email ? data.email.toLowerCase() : data.email;
  if (
    data.email !== undefined &&
    data.email &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)
  )
    throw httpError(400, 'Please enter a valid email address');
  if (!data.email && !data.phone)
    throw httpError(
      400,
      block.data.fields.includes('email')
        ? 'Please enter your email address'
        : 'Please enter your phone number',
    );
  const crm = require('../crm/service');
  await crm.ensureSchema();
  const visitorId = await crm.findOrCreateContact(site.tenant_id, {
    name: data.name,
    email: data.email,
    phone: data.phone,
  });
  if (visitorId && block.data.tag) {
    const { rows } = await pool.query(
      `SELECT tags FROM visitors WHERE id = $1`,
      [visitorId],
    );
    const tags = rows[0]?.tags || [];
    if (!tags.includes(block.data.tag.toLowerCase()))
      await crm.setTags(site.tenant_id, visitorId, [...tags, block.data.tag]);
  }
  const formName = block.data.form_name || block.data.heading || page.title;
  const { rows } = await pool.query(
    `INSERT INTO site_submissions (tenant_id, site_id, page_id, form_name, data, visitor_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [
      site.tenant_id,
      site.id,
      page.id,
      formName.slice(0, 120),
      JSON.stringify(data),
      visitorId,
    ],
  );
  events.emit(site.tenant_id, 'form.submitted', {
    form: formName,
    site_id: site.id,
    page_id: page.id,
    submission_id: rows[0].id,
    visitor_id: visitorId,
  });
  const idx = pages.findIndex((p) => p.id === page.id);
  const next =
    block.data.after === 'next'
      ? pages.slice(idx + 1).find((p) => p.published_blocks != null)
      : null;
  return { next: next ? next.path : null, blockId: block.id };
}

async function submissions(tenantId, siteId, { limit = 200 } = {}) {
  if (!(await siteRow(tenantId, siteId)))
    throw httpError(404, 'Site not found');
  const { rows } = await pool.query(
    `SELECT x.id, x.form_name, x.data, x.visitor_id, x.created_at, p.title AS page_title
       FROM site_submissions x LEFT JOIN site_pages p ON p.id = x.page_id WHERE x.site_id = $1 ORDER BY x.created_at DESC LIMIT $2`,
    [siteId, Math.min(1000, Number(limit) || 200)],
  );
  return rows;
}

/** CSV with a header row; cells that could start a spreadsheet formula are prefixed with '. */
function toCsv(rows) {
  const keys = [
    'created_at',
    'form_name',
    'page_title',
    'name',
    'email',
    'phone',
    'company',
    'message',
  ];
  const cell = (v) => {
    let s = v instanceof Date ? v.toISOString() : String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    keys.join(','),
    ...rows.map((r) =>
      keys
        .map((k) =>
          cell(
            ['created_at', 'form_name', 'page_title'].includes(k)
              ? r[k]
              : r.data?.[k],
          ),
        )
        .join(','),
    ),
  ].join('\n');
}

module.exports = {
  ensureSchema,
  httpError,
  isId,
  slugify,
  cleanTheme,
  fill,
  TEMPLATES,
  list,
  get,
  create,
  update,
  remove,
  setPublished,
  addPage,
  updatePage,
  deletePage,
  reorderPages,
  previewToken,
  verifyPreview,
  publicPage,
  recordView,
  submit,
  submissions,
  toCsv,
};
