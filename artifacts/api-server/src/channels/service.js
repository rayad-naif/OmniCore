'use strict';

/**
 * channels/service.js — SMS and WhatsApp conversations in the inbox.
 *
 * Incoming:  ingest() finds or creates the contact (by phone) and their SMS or
 *            WhatsApp conversation, appends the message and notifies the inbox.
 * Outgoing:  deliver() sends an agent's reply back through the number the
 *            conversation came in on, and records sent / failed.
 * WhatsApp:  free-form replies only within 24 hours of the customer's last
 *            message (Meta's rule); after that a pre-approved template is needed.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const { sealJson, openJson } = require('../lib/secretBox');
const { publicAppUrl } = require('../lib/env');
const { ensureSchema } = require('./schema');
const wa = require('./whatsapp');

const httpError = (status, message, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Meta allows "human agent" follow-ups on Messenger and Instagram for 7 days. */
const HUMAN_AGENT_MS = 7 * 24 * 60 * 60 * 1000;
/** Conversations whose replies go to an outside service rather than the widget or email. */
const REMOTE_CHANNELS = ['sms', 'whatsapp', 'messenger', 'instagram'];
const PHONE_CHANNELS = ['sms', 'whatsapp'];

function sockets() {
  return require('../services/socket.service');
}

// ── WhatsApp Cloud accounts ──────────────────────────────────────────────────
function publicAccount(row, req) {
  const base = req
    ? publicAppUrl(req)
    : (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return {
    id: row.id,
    label: row.label,
    brand_id: row.brand_id,
    phone_number_id: row.phone_number_id,
    waba_id: row.waba_id,
    display_phone: row.display_phone,
    verify_token: row.verify_token,
    webhook_url: `${base}/api/whatsapp/webhook/${row.inbound_key}`,
    created_at: row.created_at,
  };
}

/** The account with its decrypted token and app secret (server side only). */
function withSecrets(row) {
  if (!row) return null;
  const s = openJson(row.secrets_sealed) || {};
  return {
    ...row,
    access_token: s.access_token || '',
    app_secret: s.app_secret || '',
  };
}

async function listAccounts(tenantId, req) {
  const { rows } = await pool.query(
    `SELECT * FROM whatsapp_accounts WHERE tenant_id = $1 ORDER BY created_at`,
    [tenantId],
  );
  return rows.map((r) => publicAccount(r, req));
}

async function accountRow(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM whatsapp_accounts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

const clean = (v, max = 200) =>
  String(v ?? '')
    .trim()
    .slice(0, max);

async function saveAccount(tenantId, b, req, id = null) {
  const existing = id ? withSecrets(await accountRow(tenantId, id)) : null;
  if (id && !existing) throw httpError(404, 'WhatsApp number not found');
  const phoneNumberId = clean(
    b.phone_number_id ?? existing?.phone_number_id,
    40,
  );
  if (!/^\d{5,30}$/.test(phoneNumberId))
    throw httpError(400, 'Enter the Phone number ID from Meta (digits only)');
  const wabaId = clean(b.waba_id ?? existing?.waba_id ?? '', 40);
  if (wabaId && !/^\d{5,30}$/.test(wabaId))
    throw httpError(400, 'The WhatsApp Business Account ID is digits only');
  const accessToken =
    clean(b.access_token, 2000) || existing?.access_token || '';
  const appSecret = clean(b.app_secret, 200) || existing?.app_secret || '';
  if (!accessToken) throw httpError(400, 'Enter a permanent access token');
  if (!appSecret)
    throw httpError(
      400,
      'Enter the Meta app secret (used to check webhooks really come from Meta)',
    );
  let brandId =
    b.brand_id === undefined ? existing?.brand_id || null : b.brand_id || null;
  if (brandId) {
    const { rows } = await pool.query(
      `SELECT 1 FROM brands WHERE tenant_id = $1 AND id = $2`,
      [tenantId, brandId],
    );
    if (!rows.length) brandId = null;
  }
  // Check the credentials with Meta before saving them.
  let display = existing?.display_phone || '';
  try {
    const info = await wa.checkAccount({
      phone_number_id: phoneNumberId,
      access_token: accessToken,
    });
    display = info.display_phone || display;
  } catch (err) {
    throw httpError(400, `Meta refused these details: ${err.message}`);
  }
  const sealed = sealJson({ access_token: accessToken, app_secret: appSecret });
  const label =
    clean(b.label ?? existing?.label ?? '', 80) || display || 'WhatsApp';
  try {
    const { rows } = existing
      ? await pool.query(
          `UPDATE whatsapp_accounts SET label = $3, brand_id = $4, phone_number_id = $5, waba_id = $6, display_phone = $7, secrets_sealed = $8
            WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [
            tenantId,
            id,
            label,
            brandId,
            phoneNumberId,
            wabaId,
            display,
            sealed,
          ],
        )
      : await pool.query(
          `INSERT INTO whatsapp_accounts (tenant_id, brand_id, label, phone_number_id, waba_id, display_phone, secrets_sealed, verify_token, inbound_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [
            tenantId,
            brandId,
            label,
            phoneNumberId,
            wabaId,
            display,
            sealed,
            crypto.randomBytes(16).toString('hex'),
            crypto.randomBytes(24).toString('base64url'),
          ],
        );
    return publicAccount(rows[0], req);
  } catch (err) {
    if (err.code === '23505')
      throw httpError(
        409,
        'This WhatsApp number is already connected to a workspace',
      );
    throw err;
  }
}

async function deleteAccount(tenantId, id) {
  const { rowCount } = await pool.query(
    `DELETE FROM whatsapp_accounts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'WhatsApp number not found');
}

async function accountByKey(key) {
  const { rows } = await pool.query(
    `SELECT * FROM whatsapp_accounts WHERE inbound_key = $1`,
    [String(key || '')],
  );
  return withSecrets(rows[0]);
}

// ── Contacts and conversations ───────────────────────────────────────────────
async function defaultBrand(tenantId) {
  const { rows } = await pool.query(
    `SELECT id FROM brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1`,
    [tenantId],
  );
  if (rows[0]) return rows[0].id;
  // A new workspace may not have a brand yet; conversations need one, so make
  // one named after the company rather than dropping the customer's message.
  const { rows: created } = await pool.query(
    `INSERT INTO brands (tenant_id, brand_name) SELECT id, COALESCE(NULLIF(company_name, ''), 'Main brand') FROM tenants WHERE id = $1 RETURNING id`,
    [tenantId],
  );
  return created[0]?.id || null;
}

async function contactFor(tenantId, brandId, phone, name) {
  const { rows } = await pool.query(
    `SELECT id, display_name FROM visitors WHERE tenant_id = $1 AND phone = $2 ORDER BY last_seen_at DESC LIMIT 1`,
    [tenantId, phone],
  );
  if (rows[0]) {
    if (name && (!rows[0].display_name || rows[0].display_name === phone))
      await pool.query(`UPDATE visitors SET display_name = $2 WHERE id = $1`, [
        rows[0].id,
        name.slice(0, 120),
      ]);
    await pool.query(`UPDATE visitors SET last_seen_at = NOW() WHERE id = $1`, [
      rows[0].id,
    ]);
    return rows[0].id;
  }
  const { rows: created } = await pool.query(
    `INSERT INTO visitors (tenant_id, brand_id, session_token, phone, display_name, source)
     VALUES ($1,$2,gen_random_uuid()::text,$3,$4,'messaging') RETURNING id`,
    [tenantId, brandId, phone, (name || phone).slice(0, 120)],
  );
  require('../lib/events').emit(tenantId, 'contact.created', {
    visitor_id: created[0].id,
    source: 'messaging',
  });
  return created[0].id;
}

const channelName = (c) =>
  ({
    whatsapp: 'WhatsApp',
    sms: 'SMS',
    messenger: 'Facebook',
    instagram: 'Instagram',
  })[c] || c;

const CONV_SELECT = `SELECT c.*, COALESCE(v.display_name, v.email, 'Visitor') AS visitor_name, v.email AS visitor_email,
    b.brand_name, c.channel_account->>'kind' AS channel_kind
  FROM conversations c JOIN visitors v ON v.id = c.visitor_id LEFT JOIN brands b ON b.id = c.brand_id`;

/** The customer's latest conversation on this channel, or a new one. */
async function conversationFor({
  tenantId,
  brandId,
  channel,
  phone,
  name,
  account,
  subject,
}) {
  const { rows } = await pool.query(
    `SELECT id, visitor_id FROM conversations WHERE tenant_id = $1 AND channel = $2 AND contact_address = $3
      ORDER BY updated_at DESC LIMIT 1`,
    [tenantId, channel, phone],
  );
  // Phone channels share one contact per number; Messenger and Instagram ids
  // are per page, so their contact comes from the conversation itself.
  let visitorId;
  if (PHONE_CHANNELS.includes(channel))
    visitorId = await contactFor(tenantId, brandId, phone, name);
  else if (rows[0]) {
    visitorId = rows[0].visitor_id;
    if (name)
      await pool.query(
        `UPDATE visitors SET display_name = $2, last_seen_at = NOW() WHERE id = $1 AND (display_name IS NULL OR display_name = 'Visitor' OR display_name LIKE 'Facebook user%' OR display_name LIKE 'Instagram user%')`,
        [visitorId, name.slice(0, 120)],
      );
  } else {
    const { rows: v } = await pool.query(
      `INSERT INTO visitors (tenant_id, brand_id, session_token, display_name, source)
       VALUES ($1,$2,gen_random_uuid()::text,$3,$4) RETURNING id`,
      [
        tenantId,
        brandId,
        (name || `${channelName(channel)} user`).slice(0, 120),
        channel,
      ],
    );
    visitorId = v[0].id;
    require('../lib/events').emit(tenantId, 'contact.created', {
      visitor_id: visitorId,
      source: channel,
    });
  }
  if (rows[0]) {
    // Replies go out through the number the customer last used.
    await pool.query(
      `UPDATE conversations SET channel_account = $2 WHERE id = $1`,
      [rows[0].id, JSON.stringify(account)],
    );
    return { id: rows[0].id, created: false };
  }
  const { rows: created } = await pool.query(
    `INSERT INTO conversations (tenant_id, brand_id, visitor_id, status, channel, subject, contact_address, channel_account)
     VALUES ($1,$2,$3,'open',$4,$5,$6,$7) RETURNING id`,
    [
      tenantId,
      brandId,
      visitorId,
      channel,
      subject,
      phone,
      JSON.stringify(account),
    ],
  );
  return { id: created[0].id, created: true };
}

/**
 * Records an incoming SMS or WhatsApp message.
 * account: { kind: 'sms'|'twilio_whatsapp'|'whatsapp_cloud', id }
 */
async function ingest({
  tenantId,
  brandId,
  channel,
  phone,
  name,
  text,
  externalId,
  account,
}) {
  await ensureSchema();
  if (externalId) {
    const { rows } = await pool.query(
      `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.tenant_id = $1 AND m.external_id = $2 LIMIT 1`,
      [tenantId, externalId],
    );
    if (rows.length) return { duplicate: true };
  }
  const brand = brandId || (await defaultBrand(tenantId));
  if (!brand) return { skipped: 'no_brand' };
  const body =
    String(text || '')
      .trim()
      .slice(0, 8000) || '(empty message)';
  const conv = await conversationFor({
    tenantId,
    brandId: brand,
    channel,
    phone,
    name,
    account,
    subject: `${channelName(channel)} message from ${name || phone}`,
  });
  const { rows } = await pool.query(
    `INSERT INTO messages (conversation_id, sender_type, sender_id, message_body, external_id)
     SELECT $1, 'visitor', visitor_id, $2, $3 FROM conversations WHERE id = $1
     RETURNING id, conversation_id, sender_type, message_body, is_internal_note, attachments_json, created_at`,
    [conv.id, body, externalId || null],
  );
  await pool.query(
    `UPDATE conversations SET updated_at = NOW(), last_inbound_at = NOW(),
       status = CASE WHEN status IN ('closed','resolved') THEN 'open' ELSE status END WHERE id = $1`,
    [conv.id],
  );
  const msg = { ...rows[0], sender_name: name || phone };
  const io = sockets();
  if (conv.created) {
    const { rows: full } = await pool.query(`${CONV_SELECT} WHERE c.id = $1`, [
      conv.id,
    ]);
    if (full[0])
      io.broadcastToTenant(tenantId, 'conversation:created', full[0]);
  }
  io.broadcastToConversation(conv.id, 'server:new_message', msg);
  io.broadcastToTenant(tenantId, 'conversation:visitor_message', {
    conversationId: conv.id,
    message: msg,
  });
  const { rows: who } = await pool.query(
    `SELECT visitor_id FROM conversations WHERE id = $1`,
    [conv.id],
  );
  require('../lib/events').emit(tenantId, 'message.received', {
    conversation_id: conv.id,
    visitor_id: who[0]?.visitor_id,
    channel,
    text: body.slice(0, 500),
  });
  return { conversationId: conv.id, messageId: msg.id, created: conv.created };
}

// ── Outgoing ─────────────────────────────────────────────────────────────────
/** Throws if a free-form WhatsApp reply isn't allowed right now. */
function assertCanReply(conv) {
  if (conv.channel === 'messenger' || conv.channel === 'instagram') {
    const last = conv.last_inbound_at
      ? new Date(conv.last_inbound_at).getTime()
      : 0;
    if (Date.now() - last > HUMAN_AGENT_MS)
      throw httpError(
        409,
        `${channelName(conv.channel)} only allows replies within 7 days of the customer’s last message.`,
        { code: 'meta_window_closed' },
      );
    return;
  }
  if (conv.channel !== 'whatsapp') return;
  const last = conv.last_inbound_at
    ? new Date(conv.last_inbound_at).getTime()
    : 0;
  if (Date.now() - last > WINDOW_MS)
    throw httpError(
      409,
      'WhatsApp only allows free replies within 24 hours of the customer’s last message. Send an approved template instead.',
      { code: 'whatsapp_window_closed' },
    );
}

function windowInfo(conv) {
  if (conv.channel === 'messenger' || conv.channel === 'instagram') {
    const last = conv.last_inbound_at
      ? new Date(conv.last_inbound_at).getTime()
      : 0;
    return {
      open: last + HUMAN_AGENT_MS > Date.now(),
      standard_until: last ? new Date(last + WINDOW_MS).toISOString() : null,
      closes_at: last ? new Date(last + HUMAN_AGENT_MS).toISOString() : null,
    };
  }
  if (conv.channel !== 'whatsapp') return null;
  const last = conv.last_inbound_at
    ? new Date(conv.last_inbound_at).getTime()
    : 0;
  const closesAt = last ? last + WINDOW_MS : 0;
  return {
    open: closesAt > Date.now(),
    closes_at: closesAt ? new Date(closesAt).toISOString() : null,
  };
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
  nbsp: ' ',
};

/**
 * The inbox editor sends HTML; phones need plain text. For WhatsApp, bold,
 * italic and strikethrough become *bold*, _italic_ and ~strike~.
 */
function toPlainText(html, { whatsapp = false } = {}) {
  let s = String(html || '');
  if (!/<[a-z][^>]*>/i.test(s)) return s.trim();
  const wrap = (tags, mark) => {
    s = s.replace(
      new RegExp(`<(${tags})\\b[^>]*>([\\s\\S]*?)</\\1>`, 'gi'),
      (_, _t, inner) =>
        whatsapp && inner.trim() ? `${mark}${inner.trim()}${mark}` : inner,
    );
  };
  wrap('strong|b', '*');
  wrap('em|i', '_');
  wrap('s|strike|del', '~');
  s = s
    .replace(
      /<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_, href, text) => {
        const t = text.replace(/<[^>]+>/g, '').trim();
        return t && t !== href ? `${t} (${href})` : href;
      },
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (all, e) => {
      if (e[0] === '#') {
        const code =
          e[1] === 'x' || e[1] === 'X'
            ? parseInt(e.slice(2), 16)
            : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : all;
      }
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function absoluteUrl(url) {
  if (/^https:\/\//i.test(url)) return url;
  const base = (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return base && url.startsWith('/') ? `${base}${url}` : '';
}

async function setDelivery(messageId, status, error = null, externalId = null) {
  const { rows } = await pool.query(
    `UPDATE messages SET delivery_status = $2, delivery_error = $3, external_id = COALESCE($4, external_id)
      WHERE id = $1 RETURNING id, conversation_id, delivery_status, delivery_error`,
    [messageId, status, error ? String(error).slice(0, 300) : null, externalId],
  );
  if (rows[0])
    sockets().broadcastToConversation(
      rows[0].conversation_id,
      'server:message_updated',
      rows[0],
    );
  return rows[0];
}

/** Sends text (and attachments) to the customer through the conversation's number. */
async function sendThrough(conv, text, attachments = []) {
  const account = conv.channel_account || {};
  const to = conv.contact_address;
  if (!to) throw new Error('This conversation has no phone number');
  if (account.kind === 'messenger' || account.kind === 'instagram')
    return require('../meta/service').sendMessage(conv, text, attachments);
  const files = (Array.isArray(attachments) ? attachments : []).filter(
    (a) => a && a.url,
  );
  if (account.kind === 'whatsapp_cloud') {
    const acc = withSecrets(await accountRow(conv.tenant_id, account.id));
    if (!acc)
      throw new Error(
        'The WhatsApp number this conversation used is no longer connected',
      );
    let last = null;
    const links = [];
    for (const f of files) {
      const url = absoluteUrl(f.url);
      if (url)
        last = await wa.sendMedia(acc, to, { url, type: f.type, name: f.name });
      else links.push(f.name);
    }
    if (text || links.length)
      last = await wa.sendText(
        acc,
        to,
        [text, ...links.map((n) => `📎 ${n}`)].filter(Boolean).join('\n'),
      );
    return last;
  }
  // SMS, and WhatsApp through Twilio, go through a campaigns SMS provider.
  const campaigns = require('../campaigns/service');
  const provider = await campaigns.providerRow(conv.tenant_id, account.id);
  if (!provider)
    throw new Error(
      'The SMS number this conversation used is no longer connected',
    );
  const body = [text, ...files.map((f) => absoluteUrl(f.url) || f.name)]
    .filter(Boolean)
    .join('\n');
  if (account.kind === 'twilio_whatsapp') {
    return campaigns.sendSms(
      { ...provider, from_number: `whatsapp:${provider.from_number}` },
      `whatsapp:${to}`,
      body,
    );
  }
  return campaigns.sendSms(provider, to, body);
}

/** Called after an agent reply is saved; never throws. */
async function deliver(conversationId, message) {
  try {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT * FROM conversations WHERE id = $1`,
      [conversationId],
    );
    const conv = rows[0];
    if (
      !conv ||
      !REMOTE_CHANNELS.includes(conv.channel) ||
      message.is_internal_note
    )
      return;
    await setDelivery(message.id, 'queued');
    let attachments = message.attachments_json;
    if (typeof attachments === 'string') {
      try {
        attachments = JSON.parse(attachments);
      } catch {
        attachments = [];
      }
    }
    const text = toPlainText(message.message_body, {
      whatsapp: conv.channel === 'whatsapp',
    });
    const r = await sendThrough(conv, text, attachments);
    await setDelivery(message.id, 'sent', null, r?.id || null);
  } catch (err) {
    await setDelivery(message.id, 'failed', err.message).catch(() => {});
  }
}

function applyStatus(current, next) {
  const order = { queued: 0, sent: 1, delivered: 2, read: 3 };
  if (next === 'failed') return 'failed';
  if (!(next in order)) return null;
  return current in order && order[current] >= order[next] ? null : next;
}

/** WhatsApp delivery receipts (sent / delivered / read / failed). */
async function updateStatuses(tenantId, statuses) {
  for (const s of statuses) {
    if (!s.id) continue;
    const { rows } = await pool.query(
      `SELECT m.id, m.delivery_status FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE c.tenant_id = $1 AND m.external_id = $2 LIMIT 1`,
      [tenantId, s.id],
    );
    const next = rows[0] && applyStatus(rows[0].delivery_status, s.status);
    if (next)
      await setDelivery(
        rows[0].id,
        next,
        next === 'failed'
          ? s.error || 'WhatsApp could not deliver this message'
          : null,
      );
  }
}

// ── Staff actions ────────────────────────────────────────────────────────────
async function conversationRow(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM conversations WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function saveAgentMessage(conv, agentId, body, extra = {}) {
  const { rows } = await pool.query(
    `INSERT INTO messages (conversation_id, sender_type, sender_id, message_body)
     VALUES ($1,'agent',$2,$3) RETURNING id, conversation_id, sender_type, message_body, is_internal_note, attachments_json, created_at`,
    [conv.id, agentId, body],
  );
  await pool.query(
    `UPDATE conversations SET updated_at = NOW() WHERE id = $1`,
    [conv.id],
  );
  const { rows: a } = await pool.query(
    `SELECT name FROM agents WHERE id = $1`,
    [agentId],
  );
  const msg = { ...rows[0], sender_name: a[0]?.name || 'Agent', ...extra };
  sockets().broadcastToConversation(conv.id, 'server:new_message', msg);
  return msg;
}

async function templatesFor(tenantId, conversationId) {
  const conv = await conversationRow(tenantId, conversationId);
  if (!conv || conv.channel_account?.kind !== 'whatsapp_cloud')
    throw httpError(
      404,
      'Templates are only available for WhatsApp Cloud conversations',
    );
  const acc = withSecrets(await accountRow(tenantId, conv.channel_account.id));
  if (!acc) throw httpError(404, 'The WhatsApp number is no longer connected');
  if (!acc.waba_id)
    throw httpError(
      400,
      'Add the WhatsApp Business Account ID to this number to use templates',
    );
  try {
    return await wa.listTemplates(acc);
  } catch (err) {
    throw httpError(502, `Could not load templates from Meta: ${err.message}`);
  }
}

function cleanTemplate(b) {
  const name = clean(b.name, 512);
  const language = clean(b.language, 20);
  if (!/^[a-z0-9_]+$/.test(name)) throw httpError(400, 'Choose a template');
  if (!/^[A-Za-z_]{2,10}$/.test(language))
    throw httpError(400, 'Choose a template language');
  const params = (Array.isArray(b.params) ? b.params : [])
    .slice(0, 20)
    .map((p) => clean(p, 1000));
  if (params.some((p) => !p))
    throw httpError(400, 'Fill in every template field');
  return { name, language, params, body: clean(b.body, 4000) };
}

async function sendTemplateTo(tenantId, agentId, conversationId, b) {
  const conv = await conversationRow(tenantId, conversationId);
  if (!conv || conv.channel_account?.kind !== 'whatsapp_cloud')
    throw httpError(404, 'Conversation not found');
  const t = cleanTemplate(b);
  const acc = withSecrets(await accountRow(tenantId, conv.channel_account.id));
  if (!acc) throw httpError(404, 'The WhatsApp number is no longer connected');
  const text = wa.renderTemplate(t.body, t.params) || `Template: ${t.name}`;
  const msg = await saveAgentMessage(conv, agentId, text);
  try {
    const r = await wa.sendTemplate(acc, conv.contact_address, t);
    return { ...msg, ...(await setDelivery(msg.id, 'sent', null, r.id)) };
  } catch (err) {
    return { ...msg, ...(await setDelivery(msg.id, 'failed', err.message)) };
  }
}

async function templatesForAccount(tenantId, accountId) {
  const acc = withSecrets(await accountRow(tenantId, accountId));
  if (!acc) throw httpError(404, 'WhatsApp number not found');
  if (!acc.waba_id) return [];
  try {
    return await wa.listTemplates(acc);
  } catch (err) {
    throw httpError(502, `Could not load templates from Meta: ${err.message}`);
  }
}

async function brands(tenantId) {
  const { rows } = await pool.query(
    `SELECT id, brand_name FROM brands WHERE tenant_id = $1 ORDER BY created_at`,
    [tenantId],
  );
  return rows;
}

/** Starts a conversation with a phone number (staff-initiated). */
async function startConversation(tenantId, agentId, b) {
  await ensureSchema();
  const campaigns = require('../campaigns/service');
  const settings = await campaigns.getSettings(tenantId);
  const phone = require('../campaigns/render').normalizePhone(
    b.to,
    settings.default_country_code,
  );
  if (!phone)
    throw httpError(
      400,
      'Enter the number with its country code (e.g. +923001234567), or set a default country code under Campaigns → Settings',
    );
  let channel;
  let account;
  let brandId = null;
  if (b.via === 'whatsapp_cloud') {
    const acc = await accountRow(tenantId, b.account_id);
    if (!acc) throw httpError(400, 'Choose a WhatsApp number');
    channel = 'whatsapp';
    account = { kind: 'whatsapp_cloud', id: acc.id };
    brandId = acc.brand_id;
  } else {
    const provider = await campaigns.resolveProvider(
      tenantId,
      isId(b.account_id) ? b.account_id : null,
    );
    if (!provider)
      throw httpError(
        400,
        'Add an SMS number under Campaigns → SMS providers first',
      );
    const viaWa = b.via === 'twilio_whatsapp';
    if (viaWa && provider.provider !== 'twilio')
      throw httpError(400, 'WhatsApp through Twilio needs a Twilio number');
    channel = viaWa ? 'whatsapp' : 'sms';
    account = { kind: viaWa ? 'twilio_whatsapp' : 'sms', id: provider.id };
  }
  const brand = brandId || (await defaultBrand(tenantId));
  if (!brand) throw httpError(400, 'Create a brand first');
  const name = clean(b.name, 120);
  const conv = await conversationFor({
    tenantId,
    brandId: brand,
    channel,
    phone,
    name,
    account,
    subject: `${channelName(channel)} with ${name || phone}`,
  });
  const row = await conversationRow(tenantId, conv.id);
  let message;
  if (account.kind === 'whatsapp_cloud' && b.template) {
    message = await sendTemplateTo(tenantId, agentId, conv.id, b.template);
  } else {
    const text = clean(b.text, 1600);
    if (!text) throw httpError(400, 'Write a message');
    // A WhatsApp chat can't be started with free text: Meta requires a template.
    if (channel === 'whatsapp') assertCanReply(row);
    message = await saveAgentMessage(row, agentId, text);
    await deliver(conv.id, message);
    const { rows } = await pool.query(
      `SELECT delivery_status, delivery_error FROM messages WHERE id = $1`,
      [message.id],
    );
    message = { ...message, ...rows[0] };
  }
  const { rows: full } = await pool.query(`${CONV_SELECT} WHERE c.id = $1`, [
    conv.id,
  ]);
  if (conv.created && full[0])
    sockets().broadcastToTenant(tenantId, 'conversation:created', full[0]);
  return { conversation: full[0], message };
}

/** Sending options for the "New message" form. */
async function sendOptions(tenantId, req) {
  await ensureSchema();
  const { rows } = await pool
    .query(
      `SELECT id, provider, label, from_number FROM sms_providers WHERE tenant_id = $1 ORDER BY is_default DESC, created_at`,
      [tenantId],
    )
    .catch(() => ({ rows: [] }));
  return {
    sms: rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      label: r.label || r.provider,
      from_number: r.from_number,
    })),
    whatsapp: (await listAccounts(tenantId, req)).map((a) => ({
      id: a.id,
      label: a.label,
      display_phone: a.display_phone,
    })),
  };
}

module.exports = {
  ensureSchema,
  httpError,
  isId,
  WINDOW_MS,
  HUMAN_AGENT_MS,
  REMOTE_CHANNELS,
  ingest,
  setDelivery,
  absoluteUrl,
  listAccounts,
  saveAccount,
  deleteAccount,
  accountByKey,
  assertCanReply,
  windowInfo,
  toPlainText,
  applyStatus,
  deliver,
  updateStatuses,
  templatesFor,
  templatesForAccount,
  brands,
  cleanTemplate,
  sendTemplateTo,
  startConversation,
  sendOptions,
  conversationRow,
};
