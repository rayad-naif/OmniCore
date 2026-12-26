'use strict';

/**
 * campaigns/render.js — pure helpers: merge tags, phone numbers, SMS segments
 * and signed unsubscribe links. No database access, so they are easy to test.
 */

const crypto = require('node:crypto');
const { isUnicode, digits } = require('./providers');

const MERGE_TAGS = [
  'first_name',
  'last_name',
  'name',
  'email',
  'phone',
  'brand',
  'unsubscribe_url',
];

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Values for one contact's merge tags. */
function contactVars(contact = {}, extra = {}) {
  const name = String(contact.display_name || '').trim();
  const [first = '', ...rest] = name.split(/\s+/);
  return {
    first_name: first,
    last_name: rest.join(' '),
    name,
    email: contact.email || '',
    phone: contact.phone || '',
    brand: contact.brand_name || '',
    ...extra,
  };
}

/**
 * Replaces {{tag}} and {{tag|fallback}}. In HTML mode values are escaped
 * (except the unsubscribe URL, which is ours).
 */
function fill(template, vars, { html = false } = {}) {
  return String(template || '').replace(
    /\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/gi,
    (m, tag, fallback) => {
      const key = tag.toLowerCase();
      if (!MERGE_TAGS.includes(key)) return m;
      const v = vars[key] || (fallback ?? '').trim();
      return html && key !== 'unsubscribe_url' ? escapeHtml(v) : v;
    },
  );
}

/**
 * Normalises a phone number to E.164. Numbers without a leading + get the
 * workspace's default country code (a leading 0 is the trunk prefix and is
 * dropped: 0300 1234567 with +92 → +923001234567). Returns '' when invalid.
 */
function normalizePhone(raw, defaultCountryCode = '') {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  let out;
  if (s.startsWith('+')) out = `+${digits(s)}`;
  else {
    const cc = digits(defaultCountryCode);
    if (!cc) return '';
    out = `+${cc}${digits(s).replace(/^0+/, '')}`;
  }
  const n = out.length - 1;
  return n >= 8 && n <= 15 ? out : '';
}

/** Characters and parts (segments) an SMS will use. */
function smsSegments(text) {
  const s = String(text || '');
  const unicode = isUnicode(s);
  // GSM-7 extension characters count twice.
  const len = unicode
    ? [...s].length
    : s.length + (s.match(/[\^{}\\[~\]|€]/g) || []).length;
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  const parts = len === 0 ? 0 : len <= single ? 1 : Math.ceil(len / multi);
  return { length: len, parts, unicode };
}

const STOP_WORDS = ['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit'];
const START_WORDS = ['start', 'unstop', 'subscribe'];
/** 'stop', 'start' or null for an inbound SMS body. */
function keyword(text) {
  const w = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (STOP_WORDS.includes(w)) return 'stop';
  if (START_WORDS.includes(w)) return 'start';
  return null;
}

// ── Unsubscribe tokens: <message id>.<hmac> ──────────────────────────────────
function secret() {
  const s = process.env.CAMPAIGN_SECRET || process.env.JWT_SECRET || '';
  if (!s) throw new Error('JWT_SECRET is not set');
  return s;
}
const sign = (id) =>
  crypto
    .createHmac('sha256', secret())
    .update(`omnicore-unsub:${id}`)
    .digest('base64url')
    .slice(0, 32);

function unsubscribeToken(messageId) {
  return `${messageId}.${sign(messageId)}`;
}

/** The message id for a valid token, else null. */
function verifyUnsubscribeToken(token) {
  const [id, sig] = String(token || '').split('.');
  if (!id || !sig || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const want = Buffer.from(sign(id));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got)
    ? id
    : null;
}

/** Wraps a campaign's HTML body in a simple, client-safe layout with the footer. */
function emailLayout({ bodyHtml, preheader = '', footerHtml }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f5f7;">
<span style="display:none!important;opacity:0;color:transparent;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;">
<tr><td style="padding:28px 28px 20px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;">${bodyHtml}</td></tr>
</table>
<div style="max-width:600px;padding:16px 12px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6b7280;text-align:center;">${footerHtml}</div>
</td></tr></table></body></html>`;
}

/** Plain-text version of an HTML body. */
function htmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/li)>/gi, '\n')
    .replace(/<li>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = {
  MERGE_TAGS,
  escapeHtml,
  contactVars,
  fill,
  normalizePhone,
  smsSegments,
  keyword,
  unsubscribeToken,
  verifyUnsubscribeToken,
  emailLayout,
  htmlToText,
};
