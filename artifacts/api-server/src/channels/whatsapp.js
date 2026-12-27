'use strict';

/**
 * channels/whatsapp.js — WhatsApp Cloud API (Meta Graph API).
 *
 *   verifySignature(rawBody, header, appSecret)   X-Hub-Signature-256 check
 *   parseWebhook(body)  → { messages: [...], statuses: [...] }
 *   sendText / sendMedia / sendTemplate           → { id }
 *   listTemplates(account)                         approved message templates
 *   renderTemplate(tpl, params)                    the body text, for the inbox record
 *
 * WHATSAPP_GRAPH_URL overrides the API base (tests point it at a local server).
 */

const crypto = require('node:crypto');

const base = () =>
  (
    process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v21.0'
  ).replace(/\/+$/, '');
const TIMEOUT_MS = 15_000;

function verifySignature(rawBody, header, appSecret) {
  if (!appSecret || !Buffer.isBuffer(rawBody)) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(header || ''));
  if (!m) return false;
  const want = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  const got = Buffer.from(m[1], 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const KIND_LABEL = {
  image: '📷 Photo',
  video: '🎬 Video',
  audio: '🎤 Voice message',
  document: '📎 Document',
  sticker: 'Sticker',
  location: '📍 Location',
  contacts: '👤 Contact card',
};

/** Turns one incoming WhatsApp message into inbox text. */
function messageText(m) {
  switch (m.type) {
    case 'text':
      return m.text?.body || '';
    case 'button':
      return m.button?.text || '';
    case 'interactive':
      return (
        m.interactive?.button_reply?.title ||
        m.interactive?.list_reply?.title ||
        ''
      );
    case 'reaction':
      return m.reaction?.emoji ? `Reacted ${m.reaction.emoji}` : '';
    case 'location': {
      const l = m.location || {};
      const where = [l.name, l.address].filter(Boolean).join(', ');
      return `${KIND_LABEL.location}${where ? `: ${where}` : ''} (https://maps.google.com/?q=${Number(l.latitude)},${Number(l.longitude)})`;
    }
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
    case 'sticker': {
      const media = m[m.type] || {};
      const caption = media.caption || media.filename || '';
      return `${KIND_LABEL[m.type]}${caption ? `: ${caption}` : ''} (open WhatsApp to view)`;
    }
    case 'contacts':
      return `${KIND_LABEL.contacts}: ${(m.contacts || [])
        .map((c) => c.name?.formatted_name)
        .filter(Boolean)
        .join(', ')}`;
    default:
      return `Unsupported WhatsApp message (${String(m.type || 'unknown')})`;
  }
}

/** Flattens a webhook delivery into messages and delivery statuses. */
function parseWebhook(body) {
  const out = { messages: [], statuses: [] };
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      const v = change.value || {};
      const phoneNumberId = String(v.metadata?.phone_number_id || '');
      const names = new Map(
        (v.contacts || []).map((c) => [String(c.wa_id), c.profile?.name || '']),
      );
      for (const m of v.messages || []) {
        const from = String(m.from || '').replace(/\D/g, '');
        if (!from) continue;
        out.messages.push({
          phoneNumberId,
          from: `+${from}`,
          name: names.get(String(m.from)) || '',
          id: String(m.id || ''),
          text: messageText(m),
          timestamp: Number(m.timestamp) || null,
        });
      }
      for (const s of v.statuses || []) {
        out.statuses.push({
          phoneNumberId,
          id: String(s.id || ''),
          status: String(s.status || ''),
          error: s.errors?.[0]
            ? `${s.errors[0].title || 'Error'}${s.errors[0].code ? ` (${s.errors[0].code})` : ''}`
            : null,
        });
      }
    }
  }
  return out;
}

async function graph(path, { token, method = 'GET', body } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base()}${path}`, {
      method,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const e = json?.error;
      const msg =
        e?.error_user_msg ||
        e?.message ||
        `WhatsApp request failed (${res.status})`;
      throw Object.assign(new Error(msg), {
        status: res.status,
        code: e?.code,
      });
    }
    return json;
  } catch (err) {
    if (err.name === 'AbortError')
      throw new Error('WhatsApp did not respond in time');
    throw err;
  } finally {
    clearTimeout(t);
  }
}

const toWa = (phone) => String(phone || '').replace(/\D/g, '');

async function send(account, payload) {
  const json = await graph(
    `/${encodeURIComponent(account.phone_number_id)}/messages`,
    {
      token: account.access_token,
      method: 'POST',
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...payload,
      },
    },
  );
  const id = json?.messages?.[0]?.id;
  if (!id) throw new Error('WhatsApp did not return a message id');
  return { id };
}

const sendText = (account, to, text) =>
  send(account, {
    to: toWa(to),
    type: 'text',
    text: { body: String(text).slice(0, 4096), preview_url: true },
  });

function sendMedia(account, to, { url, type, name, caption }) {
  const kind = /^image\/(jpeg|png)$/i.test(type || '') ? 'image' : 'document';
  const media =
    kind === 'image'
      ? { link: url, ...(caption ? { caption } : {}) }
      : {
          link: url,
          filename: name || 'file',
          ...(caption ? { caption } : {}),
        };
  return send(account, { to: toWa(to), type: kind, [kind]: media });
}

function sendTemplate(account, to, { name, language, params = [] }) {
  return send(account, {
    to: toWa(to),
    type: 'template',
    template: {
      name,
      language: { code: language },
      ...(params.length
        ? {
            components: [
              {
                type: 'body',
                parameters: params.map((p) => ({
                  type: 'text',
                  text: String(p),
                })),
              },
            ],
          }
        : {}),
    },
  });
}

async function listTemplates(account) {
  if (!account.waba_id) return [];
  const json = await graph(
    `/${encodeURIComponent(account.waba_id)}/message_templates?fields=name,language,status,category,components&limit=200`,
    { token: account.access_token },
  );
  return (json?.data || [])
    .filter((t) => t.status === 'APPROVED')
    .map((t) => {
      const body =
        (t.components || []).find((c) => c.type === 'BODY')?.text || '';
      const count = new Set(body.match(/\{\{\d+\}\}/g) || []).size;
      return {
        name: t.name,
        language: t.language,
        category: t.category,
        body,
        params: count,
      };
    });
}

/** Fills {{1}}, {{2}}… with the given values. */
function renderTemplate(body, params = []) {
  return String(body || '').replace(/\{\{(\d+)\}\}/g, (all, n) =>
    params[Number(n) - 1] != null ? String(params[Number(n) - 1]) : all,
  );
}

/** Checks a token and phone number id by reading the number's details. */
async function checkAccount(account) {
  const json = await graph(
    `/${encodeURIComponent(account.phone_number_id)}?fields=display_phone_number,verified_name`,
    {
      token: account.access_token,
    },
  );
  return {
    display_phone: json?.display_phone_number || '',
    verified_name: json?.verified_name || '',
  };
}

module.exports = {
  verifySignature,
  messageText,
  parseWebhook,
  sendText,
  sendMedia,
  sendTemplate,
  listTemplates,
  renderTemplate,
  checkAccount,
};
