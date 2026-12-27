'use strict';

/**
 * sites/page.js — published sites at /s/:slug and /s/:slug/:path.
 *
 * Pages are plain server-rendered HTML with no JavaScript (script-src 'none').
 * Forms post to the same URL; the server redirects to the next funnel step,
 * or back with a thank-you or error message. Drafts show with ?preview=<signed token>.
 */

const express = require('express');
const logger = require('../utils/logger');
const svc = require('./service');
const { renderBlocks, esc } = require('./blocks');

const FONT = {
  system: 'system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif',
  serif: 'Georgia,"Times New Roman",serif',
  rounded:
    'ui-rounded,"SF Pro Rounded","Nunito","Segoe UI",system-ui,sans-serif',
  mono: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace',
};

const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' https: data:",
  "media-src 'self' https:",
  'frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com',
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

function css(theme) {
  const c = /^#[0-9a-f]{6}$/i.test(theme?.color || '')
    ? theme.color
    : '#b8892f';
  const dark = theme?.mode === 'dark';
  return `:root{--brand:${c};--bg:${dark ? '#0b1120' : '#ffffff'};--alt:${dark ? '#111827' : '#f7f7f9'};--text:${dark ? '#e5e7eb' : '#0f172a'};--muted:${dark ? '#9ca3af' : '#64748b'};--line:${dark ? '#1f2937' : '#e5e7eb'};--card:${dark ? '#111827' : '#ffffff'}}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);font:17px/1.6 ${FONT[theme?.font] || FONT.system}}
img{max-width:100%;height:auto;display:block}a{color:var(--brand)}h1,h2,h3{line-height:1.2;margin:0 0 .5em}h1{font-size:clamp(32px,5vw,54px)}h2{font-size:clamp(24px,3.2vw,36px)}h3{font-size:20px}
.wrap{max-width:1100px;margin:0 auto;padding:0 20px}.narrow{max-width:760px}.center{text-align:center}.row{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.site-header{border-bottom:1px solid var(--line);padding:14px 0;position:sticky;top:0;background:var(--bg);z-index:5}.brand{text-decoration:none;color:var(--text)}.logo{font-weight:800;font-size:20px}.logo-img{max-height:40px}.nav{display:flex;gap:18px;flex-wrap:wrap}.nav a{color:var(--text);text-decoration:none;opacity:.8}.nav a[aria-current]{opacity:1;font-weight:600;border-bottom:2px solid var(--brand)}
.btn{display:inline-block;background:var(--brand);color:#fff;text-decoration:none;border:0;border-radius:10px;padding:12px 22px;font:inherit;font-weight:600;cursor:pointer}.btn.small{padding:8px 14px;font-size:15px}.btn.big{padding:15px 28px;font-size:18px}
.hero{padding:72px 0}.hero-center .wrap{text-align:center;max-width:860px}.hero-center .hero-img{margin:36px auto 0;border-radius:16px}.hero-split .wrap{display:grid;grid-template-columns:1.1fr 1fr;gap:40px;align-items:center}.hero-split .hero-img{border-radius:16px}@media(max-width:800px){.hero-split .wrap{grid-template-columns:1fr}}
.lead{font-size:20px;color:var(--muted);margin:0 0 28px}.block{padding:56px 0}.alt{background:var(--alt)}.cta{background:var(--alt)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px;margin-top:24px}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px}blockquote.card{margin:0}cite{display:block;margin-top:10px;color:var(--muted);font-style:normal;font-weight:600}
.price .amount{font-size:30px;font-weight:800;margin:4px 0 12px}.price ul{padding-left:20px;margin:0 0 20px}figure{margin:0}figcaption{color:var(--muted);text-align:center;margin-top:8px;font-size:15px}
.faq{border-bottom:1px solid var(--line);padding:14px 0}.faq summary{cursor:pointer;font-weight:600}.video{position:relative;padding-top:56.25%;border-radius:14px;overflow:hidden;background:#000}.video iframe,.video video{position:absolute;inset:0;width:100%;height:100%;border:0}
.form form{display:grid;gap:6px;margin-top:12px}.form label{font-size:15px;font-weight:600;margin-top:8px}.opt{color:var(--muted);font-weight:400}.form input,.form textarea{width:100%;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--text);font:inherit}.form .btn{margin-top:14px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}.err{color:#dc2626;font-weight:600}.success{border-color:#10b981}
.spacer-sm{height:24px}.spacer-md{height:56px}.spacer-lg{height:110px}.site-footer{border-top:1px solid var(--line);padding:28px 0;color:var(--muted);font-size:15px;text-align:center}
.preview-bar{background:#fef3c7;color:#92400e;text-align:center;padding:8px;font:14px system-ui,sans-serif}`;
}

function notFound(res) {
  res
    .status(404)
    .set('Content-Security-Policy', CSP)
    .type('html')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found</title><style>body{font:17px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#334155}</style></head><body><div><h1>Page not found</h1><p>This page doesn’t exist or isn’t published yet.</p></div></body></html>`,
    );
}

function pageUrl(slug, path, preview) {
  return `/s/${encodeURIComponent(slug)}${path ? `/${encodeURIComponent(path)}` : ''}${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`;
}

function render(res, found, { preview, submitted, formError }) {
  const { site, pages, page, blocks, isPreview } = found;
  const visible = isPreview
    ? pages
    : pages.filter((p) => p.published_blocks != null);
  const idx = visible.findIndex((p) => p.id === page.id);
  const next = visible[idx + 1];
  const keep = isPreview ? preview : null;
  const ctx = {
    siteName: site.name,
    kind: site.kind,
    base: `/s/${site.slug}`,
    nav: visible.map((p) => ({
      title: p.title,
      url: pageUrl(site.slug, p.path, keep),
      current: p.id === page.id,
    })),
    nextUrl: next ? pageUrl(site.slug, next.path, keep) : '',
    submitUrl: pageUrl(site.slug, page.path, keep),
    submitted,
    formError,
  };
  const title =
    page.seo?.title ||
    (page.path
      ? `${page.title} – ${site.seo?.title || site.name}`
      : site.seo?.title || site.name);
  const description = page.seo?.description || site.seo?.description || '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${description ? `<meta name="description" content="${esc(description)}">` : ''}
<meta property="og:title" content="${esc(title)}">${description ? `<meta property="og:description" content="${esc(description)}">` : ''}
${isPreview || !site.published ? '<meta name="robots" content="noindex">' : ''}
<style>${css(site.theme)}</style></head><body>
${isPreview ? '<div class="preview-bar">Preview: this is your draft. Visitors see the published version.</div>' : ''}
${renderBlocks(blocks, ctx)}
</body></html>`;
  res
    .set('Content-Security-Policy', CSP)
    .set('Cache-Control', isPreview ? 'no-store' : 'public, max-age=60')
    .type('html')
    .send(html);
}

// Form submissions per IP and site: 10 per 10 minutes.
const hits = new Map();
function limited(key) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000)
    for (const [k, v] of hits)
      if (!v.some((t) => now - t < 10 * 60_000)) hits.delete(k);
  return list.length > 10;
}

const pageRouter = express.Router();
pageRouter.use(express.urlencoded({ extended: false, limit: '32kb' }));

async function show(req, res) {
  const preview =
    typeof req.query.preview === 'string' ? req.query.preview : '';
  const found = await svc.publicPage(req.params.slug, req.params.path || '', {
    preview,
  });
  if (!found?.page) return notFound(res);
  if (!found.isPreview) void svc.recordView(found.page.id);
  const sent =
    typeof req.query.sent === 'string' && /^[\w-]{1,40}$/.test(req.query.sent)
      ? req.query.sent
      : null;
  const err =
    typeof req.query.error === 'string'
      ? {
          block: String(req.query.block || ''),
          message: req.query.error.slice(0, 200),
        }
      : null;
  render(res, found, { preview, submitted: sent, formError: err });
}

async function post(req, res) {
  const preview =
    typeof req.query.preview === 'string' ? req.query.preview : '';
  const found = await svc.publicPage(req.params.slug, req.params.path || '', {
    preview,
  });
  if (!found?.page) return notFound(res);
  const blockId = String(req.body?.block || '').slice(0, 40);
  const here = pageUrl(
    found.site.slug,
    found.page.path,
    found.isPreview ? preview : null,
  );
  const join = here.includes('?') ? '&' : '?';
  // Bots fill the hidden "website" field; pretend it worked.
  if (req.body?.website)
    return res.redirect(
      303,
      `${here}${join}sent=${encodeURIComponent(blockId)}#f-${encodeURIComponent(blockId)}`,
    );
  if (limited(`${req.ip}|${found.site.id}`))
    return res.redirect(
      303,
      `${here}${join}block=${encodeURIComponent(blockId)}&error=${encodeURIComponent('Too many submissions. Please try again in a few minutes.')}#f-${encodeURIComponent(blockId)}`,
    );
  try {
    const r = await svc.submit(found, blockId, req.body);
    if (r.next !== null)
      return res.redirect(
        303,
        pageUrl(found.site.slug, r.next, found.isPreview ? preview : null),
      );
    return res.redirect(
      303,
      `${here}${join}sent=${encodeURIComponent(r.blockId)}#f-${encodeURIComponent(r.blockId)}`,
    );
  } catch (err) {
    if (!err.status || err.status >= 500)
      logger.error({ err }, 'site_submit_failed');
    const message =
      err.status && err.status < 500
        ? err.message
        : 'Something went wrong. Please try again.';
    return res.redirect(
      303,
      `${here}${join}block=${encodeURIComponent(blockId)}&error=${encodeURIComponent(message)}#f-${encodeURIComponent(blockId)}`,
    );
  }
}

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).catch(next);
pageRouter.get('/:slug', wrap(show));
pageRouter.get('/:slug/:path', wrap(show));
pageRouter.post('/:slug', wrap(post));
pageRouter.post('/:slug/:path', wrap(post));

module.exports = { pageRouter, CSP, css };
