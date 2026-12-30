'use strict';

/**
 * meta/service.js — Facebook & Instagram for a workspace.
 *
 *   meta_connections   the Facebook login that connected the workspace (user token sealed)
 *   meta_pages         Pages (+ their Instagram account): Messenger / Instagram DMs / Lead Ads
 *   meta_ad_accounts   ad accounts for Ads Manager
 *   meta_leads         Lead Ads submissions
 *
 * The Meta app itself is platform-wide: META_APP_ID, META_APP_SECRET and
 * META_WEBHOOK_VERIFY_TOKEN on the server. A Page can belong to one workspace.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const { sealJson, openJson } = require('../lib/secretBox');
const channels = require('../channels/service');
const g = require('./graph');

const httpError = channels.httpError;
const isId = channels.isId;
const clean = (v, max = 200) =>
  String(v ?? '')
    .trim()
    .slice(0, max);

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = channels
      .ensureSchema()
      .then(() =>
        pool.query(
          `CREATE TABLE IF NOT EXISTS meta_connections (
             tenant_id      UUID PRIMARY KEY,
             fb_user_id     TEXT NOT NULL,
             fb_user_name   TEXT NOT NULL DEFAULT '',
             token_sealed   TEXT NOT NULL,
             expires_at     TIMESTAMPTZ,
             connected_by   UUID,
             connected_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
           );
           CREATE TABLE IF NOT EXISTS meta_pages (
             id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
             tenant_id          UUID NOT NULL,
             brand_id           UUID,
             page_id            TEXT NOT NULL UNIQUE,
             name               TEXT NOT NULL DEFAULT '',
             token_sealed       TEXT NOT NULL,
             ig_user_id         TEXT,
             ig_username        TEXT,
             messenger_enabled  BOOLEAN NOT NULL DEFAULT true,
             instagram_enabled  BOOLEAN NOT NULL DEFAULT true,
             leads_enabled      BOOLEAN NOT NULL DEFAULT true,
             subscribed         BOOLEAN NOT NULL DEFAULT false,
             subscribe_error    TEXT,
             created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
           );
           CREATE INDEX IF NOT EXISTS idx_meta_pages_ig ON meta_pages (ig_user_id) WHERE ig_user_id IS NOT NULL;
           CREATE TABLE IF NOT EXISTS meta_ad_accounts (
             tenant_id   UUID NOT NULL,
             account_id  TEXT NOT NULL,
             name        TEXT NOT NULL DEFAULT '',
             currency    TEXT NOT NULL DEFAULT 'USD',
             status      INTEGER,
             PRIMARY KEY (tenant_id, account_id)
           );
           CREATE TABLE IF NOT EXISTS meta_leads (
             id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
             tenant_id    UUID NOT NULL,
             page_id      TEXT NOT NULL,
             leadgen_id   TEXT NOT NULL UNIQUE,
             form_id      TEXT,
             ad_id        TEXT,
             ad_name      TEXT,
             campaign     TEXT,
             visitor_id   UUID,
             name         TEXT NOT NULL DEFAULT '',
             email        TEXT NOT NULL DEFAULT '',
             phone        TEXT NOT NULL DEFAULT '',
             answers      JSONB NOT NULL DEFAULT '{}',
             created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
           );
           CREATE INDEX IF NOT EXISTS idx_meta_leads_tenant ON meta_leads (tenant_id, created_at DESC);`,
        ),
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

// ── Platform configuration ───────────────────────────────────────────────────
const appId = () => (process.env.META_APP_ID || '').trim();
const appSecret = () => (process.env.META_APP_SECRET || '').trim();
const verifyToken = () => (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
const configured = () => Boolean(appId() && appSecret());
const publicBase = () => (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
const redirectUri = () =>
  (
    process.env.META_REDIRECT_URL || `${publicBase()}/api/meta/oauth/callback`
  ).trim();

function stateSecret() {
  const s = process.env.JWT_SECRET || '';
  if (!s) throw new Error('JWT_SECRET is not set');
  return crypto.createHash('sha256').update(`meta-oauth:${s}`).digest();
}

/** A signed, 15-minute "who is connecting" token carried through Facebook's login. */
function signState(tenantId, agentId, now = Date.now()) {
  const body = Buffer.from(
    JSON.stringify({
      t: tenantId,
      a: agentId,
      e: now + 15 * 60_000,
      n: crypto.randomBytes(8).toString('hex'),
    }),
  ).toString('base64url');
  const mac = crypto
    .createHmac('sha256', stateSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${mac}`;
}

function verifyState(state, now = Date.now()) {
  const [body, mac] = String(state || '').split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', stateSecret()).update(body).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want))
    return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!isId(p.t) || !isId(p.a) || !(p.e > now)) return null;
    return { tenantId: p.t, agentId: p.a };
  } catch {
    return null;
  }
}

function loginUrl(tenantId, agentId) {
  if (!configured())
    throw httpError(
      503,
      'Facebook isn’t set up on this server yet: META_APP_ID and META_APP_SECRET are missing.',
    );
  return g.loginUrl({
    appId: appId(),
    redirectUri: redirectUri(),
    state: signState(tenantId, agentId),
  });
}

// ── Connecting ───────────────────────────────────────────────────────────────
const tokenOf = (row) => openJson(row?.token_sealed)?.token || '';

async function connectionToken(tenantId) {
  const { rows } = await pool.query(
    `SELECT token_sealed FROM meta_connections WHERE tenant_id = $1`,
    [tenantId],
  );
  const t = tokenOf(rows[0]);
  if (!t) throw httpError(400, 'Connect Facebook first');
  return t;
}

/** Finishes Facebook login: stores the token, the Pages and the ad accounts. */
async function completeLogin(code, state) {
  await ensureSchema();
  const who = verifyState(state);
  if (!who)
    throw httpError(
      400,
      'This Facebook login link has expired. Start again from OmniCore.',
    );
  if (!configured())
    throw httpError(503, 'Facebook isn’t set up on this server yet');
  const { token, expiresIn } = await g.exchangeCode({
    appId: appId(),
    appSecret: appSecret(),
    redirectUri: redirectUri(),
    code: clean(code, 2000),
  });
  const user = await g.me(token);
  await pool.query(
    `INSERT INTO meta_connections (tenant_id, fb_user_id, fb_user_name, token_sealed, expires_at, connected_by)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id) DO UPDATE SET fb_user_id = EXCLUDED.fb_user_id, fb_user_name = EXCLUDED.fb_user_name,
       token_sealed = EXCLUDED.token_sealed, expires_at = EXCLUDED.expires_at, connected_by = EXCLUDED.connected_by, connected_at = NOW()`,
    [
      who.tenantId,
      String(user.id),
      clean(user.name, 120),
      sealJson({ token }),
      expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
      who.agentId,
    ],
  );
  const result = { pages: 0, ad_accounts: 0, skipped: [] };
  for (const p of await g.pages(token)) {
    if (!p.id || !p.access_token) continue;
    const ig = p.instagram_business_account || {};
    const { rows } = await pool.query(
      `INSERT INTO meta_pages (tenant_id, page_id, name, token_sealed, ig_user_id, ig_username)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (page_id) DO UPDATE SET name = EXCLUDED.name, token_sealed = EXCLUDED.token_sealed,
         ig_user_id = EXCLUDED.ig_user_id, ig_username = EXCLUDED.ig_username
         WHERE meta_pages.tenant_id = EXCLUDED.tenant_id
       RETURNING id`,
      [
        who.tenantId,
        String(p.id),
        clean(p.name, 200),
        sealJson({ token: p.access_token }),
        ig.id ? String(ig.id) : null,
        ig.username || null,
      ],
    );
    if (!rows.length) {
      result.skipped.push(clean(p.name, 200) || String(p.id));
      continue;
    }
    result.pages += 1;
    try {
      await g.subscribePage(String(p.id), p.access_token);
      await pool.query(
        `UPDATE meta_pages SET subscribed = true, subscribe_error = NULL WHERE id = $1`,
        [rows[0].id],
      );
    } catch (err) {
      await pool.query(
        `UPDATE meta_pages SET subscribed = false, subscribe_error = $2 WHERE id = $1`,
        [rows[0].id, err.message.slice(0, 300)],
      );
    }
  }
  let accounts = [];
  try {
    accounts = await g.adAccounts(token);
  } catch {
    /* ads permission not granted */
  }
  for (const a of accounts) {
    await pool.query(
      `INSERT INTO meta_ad_accounts (tenant_id, account_id, name, currency, status) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (tenant_id, account_id) DO UPDATE SET name = EXCLUDED.name, currency = EXCLUDED.currency, status = EXCLUDED.status`,
      [
        who.tenantId,
        String(a.account_id),
        clean(a.name, 200),
        clean(a.currency, 3) || 'USD',
        Number(a.account_status) || null,
      ],
    );
    result.ad_accounts += 1;
  }
  return { tenantId: who.tenantId, ...result };
}

async function status(tenantId, { superAdmin = false } = {}) {
  await ensureSchema();
  const [{ rows: conn }, { rows: pageRows }, { rows: ads }] = await Promise.all(
    [
      pool.query(
        `SELECT fb_user_name, expires_at, connected_at FROM meta_connections WHERE tenant_id = $1`,
        [tenantId],
      ),
      pool.query(
        `SELECT id, brand_id, page_id, name, ig_user_id, ig_username, messenger_enabled, instagram_enabled, leads_enabled, subscribed, subscribe_error
         FROM meta_pages WHERE tenant_id = $1 ORDER BY name`,
        [tenantId],
      ),
      pool.query(
        `SELECT account_id, name, currency, status FROM meta_ad_accounts WHERE tenant_id = $1 ORDER BY name`,
        [tenantId],
      ),
    ],
  );
  return {
    configured: configured(),
    connection: conn[0] || null,
    pages: pageRows,
    ad_accounts: ads,
    ...(superAdmin
      ? {
          platform: {
            webhook_url: `${publicBase()}/api/meta/webhook`,
            redirect_uri: redirectUri(),
            verify_token_set: Boolean(verifyToken()),
            app_id_set: Boolean(appId()),
          },
        }
      : {}),
  };
}

async function updatePage(tenantId, id, b) {
  if (!isId(id)) throw httpError(404, 'Page not found');
  const { rows } = await pool.query(
    `SELECT * FROM meta_pages WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  const p = rows[0];
  if (!p) throw httpError(404, 'Page not found');
  const bool = (k) => (b[k] === undefined ? p[k] : Boolean(b[k]));
  let brandId = b.brand_id === undefined ? p.brand_id : b.brand_id || null;
  if (brandId) {
    const { rows: br } = await pool.query(
      `SELECT 1 FROM brands WHERE tenant_id = $1 AND id = $2`,
      [tenantId, brandId],
    );
    if (!br.length) brandId = null;
  }
  const { rows: out } = await pool.query(
    `UPDATE meta_pages SET messenger_enabled = $3, instagram_enabled = $4, leads_enabled = $5, brand_id = $6
      WHERE tenant_id = $1 AND id = $2
      RETURNING id, brand_id, page_id, name, ig_user_id, ig_username, messenger_enabled, instagram_enabled, leads_enabled, subscribed, subscribe_error`,
    [
      tenantId,
      id,
      bool('messenger_enabled'),
      bool('instagram_enabled'),
      bool('leads_enabled'),
      brandId,
    ],
  );
  return out[0];
}

async function disconnect(tenantId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT page_id, token_sealed FROM meta_pages WHERE tenant_id = $1`,
    [tenantId],
  );
  for (const p of rows)
    await g.unsubscribePage(p.page_id, tokenOf(p)).catch(() => {});
  for (const table of ['meta_pages', 'meta_ad_accounts', 'meta_connections'])
    await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
}

// ── Webhooks ─────────────────────────────────────────────────────────────────
async function pageFor(channel, accountId) {
  const col = channel === 'instagram' ? 'ig_user_id' : 'page_id';
  const { rows } = await pool.query(
    `SELECT * FROM meta_pages WHERE ${col} = $1`,
    [accountId],
  );
  return rows[0] || null;
}

async function onMessage(m) {
  const page = await pageFor(m.channel, m.accountId);
  if (
    !page ||
    !(m.channel === 'instagram'
      ? page.instagram_enabled
      : page.messenger_enabled)
  )
    return null;
  const { rows: existing } = await pool.query(
    `SELECT 1 FROM conversations WHERE tenant_id = $1 AND channel = $2 AND contact_address = $3 LIMIT 1`,
    [page.tenant_id, m.channel, m.sender],
  );
  // Look the person's name up once, when their first message arrives.
  const name = existing.length
    ? ''
    : await g.profileName(m.channel, m.sender, tokenOf(page));
  return channels.ingest({
    tenantId: page.tenant_id,
    brandId: page.brand_id,
    channel: m.channel,
    phone: m.sender,
    name:
      name ||
      (existing.length
        ? ''
        : `${m.channel === 'instagram' ? 'Instagram' : 'Facebook'} user ${m.sender.slice(-4)}`),
    text: m.text,
    externalId: m.mid ? `fb:${m.mid}` : null,
    account: { kind: m.channel, id: page.id },
  });
}

async function onDelivery(d) {
  const page = await pageFor(d.channel, d.accountId);
  if (!page || !d.mids.length) return;
  const { rows } = await pool.query(
    `SELECT m.id, m.delivery_status FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = $1 AND m.external_id = ANY($2::text[])`,
    [page.tenant_id, d.mids.map((x) => `fb:${x}`)],
  );
  for (const r of rows) {
    const next = channels.applyStatus(r.delivery_status, 'delivered');
    if (next) await channels.setDelivery(r.id, next);
  }
}

async function onRead(rd) {
  const page = await pageFor(rd.channel, rd.accountId);
  if (!page) return;
  const { rows } = await pool.query(
    `SELECT m.id, m.delivery_status FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = $1 AND c.channel = $2 AND c.contact_address = $3 AND m.sender_type = 'agent'
        AND m.delivery_status IN ('sent','delivered') AND m.created_at <= to_timestamp($4 / 1000.0)`,
    [page.tenant_id, rd.channel, rd.sender, rd.watermark],
  );
  for (const r of rows) await channels.setDelivery(r.id, 'read');
}

async function onLead(l) {
  const page = await pageFor('messenger', l.pageId);
  if (!page || !page.leads_enabled) return null;
  const { rows: dup } = await pool.query(
    `SELECT id FROM meta_leads WHERE leadgen_id = $1`,
    [l.leadgenId],
  );
  if (dup.length) return { duplicate: true };
  const lead = await g.getLead(l.leadgenId, tokenOf(page));
  const f = g.leadFields(lead.field_data);
  // The lead becomes (or updates) a contact, matched by email then phone.
  const campaigns = require('../campaigns/service');
  const settings = await campaigns
    .getSettings(page.tenant_id)
    .catch(() => ({ default_country_code: '' }));
  const phone = f.phone
    ? require('../campaigns/render').normalizePhone(
        f.phone,
        settings.default_country_code,
      ) || f.phone
    : '';
  let visitorId = null;
  if (f.email || phone) {
    const { rows } = await pool.query(
      `SELECT id FROM visitors WHERE tenant_id = $1 AND (($2 <> '' AND lower(email) = $2) OR ($3 <> '' AND phone = $3)) ORDER BY last_seen_at DESC LIMIT 1`,
      [page.tenant_id, f.email, phone],
    );
    visitorId = rows[0]?.id || null;
    if (visitorId) {
      await pool.query(
        `UPDATE visitors SET display_name = COALESCE(NULLIF(display_name, ''), $2), email = COALESCE(email, NULLIF($3, '')), phone = COALESCE(phone, NULLIF($4, '')), last_seen_at = NOW() WHERE id = $1`,
        [visitorId, f.name || null, f.email, phone],
      );
    } else {
      const { rows: brand } = await pool.query(
        `SELECT id FROM brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1`,
        [page.tenant_id],
      );
      const brandId = page.brand_id || brand[0]?.id;
      if (brandId) {
        const { rows: v } = await pool.query(
          `INSERT INTO visitors (tenant_id, brand_id, session_token, display_name, email, phone, source)
           VALUES ($1,$2,gen_random_uuid()::text,$3,NULLIF($4,''),NULLIF($5,''),'facebook_lead') RETURNING id`,
          [
            page.tenant_id,
            brandId,
            (f.name || f.email || phone || 'Facebook lead').slice(0, 120),
            f.email,
            phone,
          ],
        );
        visitorId = v[0].id;
        require('../lib/events').emit(page.tenant_id, 'contact.created', {
          visitor_id: visitorId,
          source: 'facebook_lead',
        });
      }
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO meta_leads (tenant_id, page_id, leadgen_id, form_id, ad_id, ad_name, campaign, visitor_id, name, email, phone, answers, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13::timestamptz, NOW()))
     ON CONFLICT (leadgen_id) DO NOTHING RETURNING *`,
    [
      page.tenant_id,
      l.pageId,
      l.leadgenId,
      lead.form_id || l.formId || null,
      lead.ad_id || l.adId || null,
      clean(lead.ad_name, 200) || null,
      clean(lead.campaign_name, 200) || null,
      visitorId,
      f.name.slice(0, 200),
      f.email.slice(0, 200),
      phone.slice(0, 40),
      JSON.stringify(f.answers),
      lead.created_time || null,
    ],
  );
  if (rows[0])
    require('../lib/events').emit(page.tenant_id, 'lead.received', {
      lead_id: rows[0].id,
      visitor_id: visitorId,
      page_id: l.pageId,
      form_id: rows[0].form_id,
    });
  if (rows[0])
    require('../services/socket.service').broadcastToTenant(
      page.tenant_id,
      'meta:lead',
      {
        id: rows[0].id,
        name: rows[0].name,
        email: rows[0].email,
        page: page.name,
      },
    );
  return rows[0] || null;
}

async function handleWebhook(body) {
  await ensureSchema();
  const ev = g.parseWebhook(body);
  const log = require('../utils/logger');
  for (const m of ev.messages)
    await onMessage(m).catch((err) =>
      log.error({ err }, 'meta_message_failed'),
    );
  for (const d of ev.deliveries)
    await onDelivery(d).catch((err) =>
      log.error({ err }, 'meta_delivery_failed'),
    );
  for (const r of ev.reads)
    await onRead(r).catch((err) => log.error({ err }, 'meta_read_failed'));
  for (const l of ev.leads)
    await onLead(l).catch((err) => log.error({ err }, 'meta_lead_failed'));
  return ev;
}

// ── Replies from the inbox ───────────────────────────────────────────────────
async function sendMessage(conv, text, attachments = []) {
  const { rows } = await pool.query(
    `SELECT * FROM meta_pages WHERE tenant_id = $1 AND id = $2`,
    [conv.tenant_id, conv.channel_account?.id],
  );
  const page = rows[0];
  if (!page)
    throw new Error(
      'The Facebook Page this conversation used is no longer connected',
    );
  const last = conv.last_inbound_at
    ? new Date(conv.last_inbound_at).getTime()
    : 0;
  const humanAgent = Date.now() - last > channels.WINDOW_MS;
  const send = (message) =>
    g.sendMessage({
      pageId: page.page_id,
      pageToken: tokenOf(page),
      recipient: conv.contact_address,
      message,
      humanAgent,
    });
  let r = null;
  const links = [];
  for (const f of (Array.isArray(attachments) ? attachments : []).filter(
    (a) => a && a.url,
  )) {
    const url = channels.absoluteUrl(f.url);
    if (!url) {
      links.push(f.name);
      continue;
    }
    const type = /^image\//i.test(f.type || '')
      ? 'image'
      : /^video\//i.test(f.type || '')
        ? 'video'
        : /^audio\//i.test(f.type || '')
          ? 'audio'
          : 'file';
    r = await send({
      attachment: { type, payload: { url, is_reusable: false } },
    });
  }
  const body = [text, ...links.map((n) => `📎 ${n}`)]
    .filter(Boolean)
    .join('\n');
  if (body) r = await send({ text: body.slice(0, 2000) });
  return r ? { id: `fb:${r.id}` } : null;
}

// ── Leads and ads ────────────────────────────────────────────────────────────
async function listLeads(tenantId, { limit = 100 } = {}) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT l.id, l.name, l.email, l.phone, l.answers, l.ad_name, l.campaign, l.visitor_id, l.created_at, p.name AS page_name
       FROM meta_leads l LEFT JOIN meta_pages p ON p.page_id = l.page_id
      WHERE l.tenant_id = $1 ORDER BY l.created_at DESC LIMIT $2`,
    [tenantId, Math.min(500, Number(limit) || 100)],
  );
  return rows;
}

/** Removes the Lead Ads answers kept for a contact that is being deleted. */
async function deleteContactLeads(tenantId, visitorId) {
  await ensureSchema();
  await pool.query(
    `DELETE FROM meta_leads WHERE tenant_id = $1 AND visitor_id = $2`,
    [tenantId, visitorId],
  );
}

async function adAccount(tenantId, accountId) {
  const { rows } = await pool.query(
    `SELECT * FROM meta_ad_accounts WHERE tenant_id = $1 AND account_id = $2`,
    [tenantId, String(accountId || '')],
  );
  if (!rows[0]) throw httpError(404, 'Ad account not found');
  return rows[0];
}

async function adsOverview(tenantId, accountId, preset) {
  await ensureSchema();
  const acc = await adAccount(tenantId, accountId);
  const p = g.PRESETS.includes(preset) ? preset : 'last_7d';
  try {
    return {
      account: acc,
      preset: p,
      ...(await g.accountOverview(
        await connectionToken(tenantId),
        acc.account_id,
        p,
      )),
    };
  } catch (err) {
    if (err.status && err.status < 500 && !err.code) throw err;
    throw httpError(502, `Facebook: ${err.message}`);
  }
}

async function changeCampaign(tenantId, accountId, campaignId, b) {
  await ensureSchema();
  const acc = await adAccount(tenantId, accountId);
  if (!/^\d{1,30}$/.test(String(campaignId)))
    throw httpError(404, 'Campaign not found');
  const changes = {};
  if (b.status !== undefined) {
    if (!['ACTIVE', 'PAUSED'].includes(b.status))
      throw httpError(400, 'Status must be ACTIVE or PAUSED');
    changes.status = b.status;
  }
  if (b.daily_budget !== undefined) {
    const v = Math.round(Number(b.daily_budget));
    if (!Number.isFinite(v) || v < 100)
      throw httpError(400, 'Enter a daily budget of at least 1.00');
    changes.daily_budget = v;
  }
  if (!Object.keys(changes).length) throw httpError(400, 'Nothing to change');
  const token = await connectionToken(tenantId);
  try {
    // Only campaigns in this workspace's own ad account can be changed.
    const c = await g.campaignAccount(token, campaignId);
    if (String(c.account_id) !== String(acc.account_id))
      throw httpError(404, 'Campaign not found');
    await g.updateCampaign(token, campaignId, changes);
  } catch (err) {
    if (err.status === 404 && !err.code) throw err;
    throw httpError(502, `Facebook: ${err.message}`);
  }
  return { ok: true, ...changes };
}

module.exports = {
  ensureSchema,
  configured,
  verifyToken,
  appSecret,
  signState,
  verifyState,
  loginUrl,
  completeLogin,
  status,
  updatePage,
  disconnect,
  handleWebhook,
  sendMessage,
  listLeads,
  deleteContactLeads,
  adsOverview,
  changeCampaign,
};
