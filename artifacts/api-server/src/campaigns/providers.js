'use strict';

/**
 * campaigns/providers.js — SMS providers a workspace can send through.
 *
 * Each adapter has:
 *   fields   credential/setting fields the dashboard form shows (secret ones are sealed)
 *   send({ creds, from, to, text })  → { id }   (throws on failure, with a readable message)
 *   inbound(req) → { from, text, id? } | null   (parses an inbound SMS webhook)
 *
 * `to` is E.164 (+923001234567). Providers that want digits only get them stripped here.
 */

const { isSafeHost } = require('../rdns/crawler');

const TIMEOUT_MS = 15_000;

async function http(
  url,
  { method = 'POST', headers = {}, body, redirect = 'follow' } = {},
) {
  const res = await fetch(url, {
    method,
    headers,
    body,
    redirect,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const raw = await res.text();
  let json = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, raw, json };
}

const form = (obj) =>
  new URLSearchParams(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== ''),
  ).toString();
const basic = (u, p) =>
  'Basic ' + Buffer.from(`${u}:${p}`, 'utf8').toString('base64');
const digits = (s) => String(s || '').replace(/\D/g, '');
const fail = (provider, r, detail) => {
  const msg =
    detail ||
    r.json?.message ||
    r.json?.error_message ||
    r.json?.error?.message ||
    r.json?.errors?.[0]?.detail ||
    r.json?.errors?.[0]?.description ||
    r.raw?.slice(0, 200) ||
    `HTTP ${r.status}`;
  const err = new Error(`${provider}: ${msg}`);
  err.status = r.status;
  return err;
};
/** True when a message needs UCS-2 (e.g. Urdu, emoji) instead of GSM-7. */
const isUnicode = (text) =>
  // eslint-disable-next-line no-control-regex
  /[^\u0000-\u007f£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà€]/.test(text);

/** Reads a field from a JSON or form body, or the query string. */
const pick = (req, ...names) => {
  for (const n of names) {
    const v = req.body?.[n] ?? req.query?.[n];
    if (v != null && v !== '') return String(v);
  }
  return '';
};

const PROVIDERS = {
  twilio: {
    label: 'Twilio',
    fields: [
      { key: 'account_sid', label: 'Account SID', required: true },
      {
        key: 'auth_token',
        label: 'Auth token',
        required: true,
        secret: true,
      },
      {
        key: 'messaging_service_sid',
        label: 'Messaging service SID (optional, used instead of the sender)',
      },
    ],
    async send({ creds, from, to, text }) {
      const r = await http(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.account_sid)}/Messages.json`,
        {
          headers: {
            Authorization: basic(creds.account_sid, creds.auth_token),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form({
            To: to,
            Body: text,
            ...(creds.messaging_service_sid
              ? { MessagingServiceSid: creds.messaging_service_sid }
              : { From: from }),
          }),
        },
      );
      if (!r.ok || !r.json?.sid) throw fail('Twilio', r);
      return { id: r.json.sid };
    },
    inbound: (req) => ({
      from: pick(req, 'From'),
      text: pick(req, 'Body'),
      id: pick(req, 'MessageSid', 'SmsSid'),
    }),
  },

  vonage: {
    label: 'Vonage (Nexmo)',
    fields: [
      { key: 'api_key', label: 'API key', required: true },
      { key: 'api_secret', label: 'API secret', required: true, secret: true },
    ],
    async send({ creds, from, to, text }) {
      const r = await http('https://rest.nexmo.com/sms/json', {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({
          api_key: creds.api_key,
          api_secret: creds.api_secret,
          from: from.startsWith('+') ? digits(from) : from,
          to: digits(to),
          text,
          type: isUnicode(text) ? 'unicode' : undefined,
        }),
      });
      const m = r.json?.messages?.[0];
      if (!r.ok || !m || m.status !== '0')
        throw fail('Vonage', r, m?.['error-text']);
      return { id: m['message-id'] };
    },
    inbound: (req) => ({
      from: pick(req, 'msisdn'),
      text: pick(req, 'text'),
      id: pick(req, 'messageId'),
    }),
  },

  plivo: {
    label: 'Plivo',
    fields: [
      { key: 'auth_id', label: 'Auth ID', required: true },
      { key: 'auth_token', label: 'Auth token', required: true, secret: true },
    ],
    async send({ creds, from, to, text }) {
      const r = await http(
        `https://api.plivo.com/v1/Account/${encodeURIComponent(creds.auth_id)}/Message/`,
        {
          headers: {
            Authorization: basic(creds.auth_id, creds.auth_token),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            src: from.startsWith('+') ? digits(from) : from,
            dst: digits(to),
            text,
          }),
        },
      );
      const id = r.json?.message_uuid?.[0];
      if (!r.ok || !id) throw fail('Plivo', r, r.json?.error);
      return { id };
    },
    inbound: (req) => ({
      from: pick(req, 'From'),
      text: pick(req, 'Text'),
      id: pick(req, 'MessageUUID'),
    }),
  },

  telnyx: {
    label: 'Telnyx',
    fields: [
      { key: 'api_key', label: 'API key', required: true, secret: true },
      {
        key: 'messaging_profile_id',
        label: 'Messaging profile ID (optional)',
      },
    ],
    async send({ creds, from, to, text }) {
      const r = await http('https://api.telnyx.com/v2/messages', {
        headers: {
          Authorization: `Bearer ${creds.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to,
          text,
          ...(creds.messaging_profile_id
            ? { messaging_profile_id: creds.messaging_profile_id }
            : {}),
        }),
      });
      if (!r.ok || !r.json?.data?.id) throw fail('Telnyx', r);
      return { id: r.json.data.id };
    },
    inbound: (req) => {
      const p = req.body?.data?.payload;
      if (!p || req.body?.data?.event_type !== 'message.received') return null;
      return {
        from: p.from?.phone_number || '',
        text: p.text || '',
        id: p.id || '',
      };
    },
  },

  messagebird: {
    label: 'MessageBird',
    fields: [
      { key: 'access_key', label: 'Access key', required: true, secret: true },
    ],
    async send({ creds, from, to, text }) {
      const r = await http('https://rest.messagebird.com/messages', {
        headers: {
          Authorization: `AccessKey ${creds.access_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          originator: from.startsWith('+') ? digits(from) : from,
          recipients: [digits(to)],
          body: text,
          datacoding: 'auto',
        }),
      });
      if (!r.ok || !r.json?.id) throw fail('MessageBird', r);
      return { id: r.json.id };
    },
    inbound: (req) => ({
      from: pick(req, 'originator'),
      text: pick(req, 'payload', 'body'),
      id: pick(req, 'id'),
    }),
  },

  http: {
    label: 'Custom HTTP gateway (Pakistan and other local providers)',
    fields: [
      {
        key: 'url',
        label: 'Request URL',
        required: true,
        help: 'Placeholders: {{to}} (+92300…), {{to_digits}} (92300…), {{to_local}} (0300…), {{from}}, {{message}}',
      },
      { key: 'method', label: 'Method (GET or POST)', placeholder: 'POST' },
      {
        key: 'body_format',
        label: 'Body format (json, form or none)',
        placeholder: 'json',
      },
      {
        key: 'body',
        label: 'Body template',
        multiline: true,
        help: 'For json, write the JSON with placeholders, e.g. {"to":"{{to_digits}}","text":"{{message}}"}. For form, use key=value lines.',
      },
      {
        key: 'headers',
        label: 'Headers (one "Name: value" per line)',
        multiline: true,
        secret: true,
      },
      {
        key: 'success_contains',
        label: 'Response must contain (optional)',
        help: 'Some gateways answer HTTP 200 even on failure; set the text a successful reply contains.',
      },
      {
        key: 'id_field',
        label: 'Message ID field in the JSON reply (optional, e.g. data.id)',
      },
    ],
    async send({ creds, from, to, text }) {
      const vars = {
        to,
        to_digits: digits(to),
        to_local: to.startsWith('+92') ? `0${to.slice(3)}` : digits(to),
        from: from || '',
      };
      const fill = (tpl, enc) =>
        String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => {
          const v = k === 'message' ? text : (vars[k] ?? '');
          return enc(v);
        });
      const method = String(creds.method || 'POST').toUpperCase();
      const fmt = String(creds.body_format || 'json').toLowerCase();
      const url = fill(creds.url, encodeURIComponent);
      const headers = {};
      for (const line of String(creds.headers || '').split('\n')) {
        const i = line.indexOf(':');
        if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
      let body;
      if (method !== 'GET' && fmt === 'json') {
        body = fill(creds.body, (v) => JSON.stringify(String(v)).slice(1, -1));
        headers['Content-Type'] ||= 'application/json';
      } else if (method !== 'GET' && fmt === 'form') {
        body = String(creds.body || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => {
            const i = l.indexOf('=');
            const k = i < 0 ? l : l.slice(0, i);
            const v = i < 0 ? '' : l.slice(i + 1);
            return `${encodeURIComponent(k.trim())}=${fill(v.trim(), encodeURIComponent)}`;
          })
          .join('&');
        headers['Content-Type'] ||= 'application/x-www-form-urlencoded';
      }
      // The URL is typed by a workspace admin: never let it reach private addresses.
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        throw new Error('Gateway: the request URL is not valid');
      }
      if (!(await isSafeHost(host)))
        throw new Error('Gateway: the request URL points to a private address');
      const r = await http(url, { method, headers, body, redirect: 'error' });
      if (!r.ok) throw fail('Gateway', r);
      if (creds.success_contains && !r.raw.includes(creds.success_contains))
        throw fail('Gateway', r, `unexpected reply: ${r.raw.slice(0, 200)}`);
      let id = '';
      if (creds.id_field && r.json) {
        id = String(
          creds.id_field
            .split('.')
            .reduce((o, k) => (o == null ? o : o[k]), r.json) ?? '',
        );
      }
      return { id };
    },
    inbound: (req) => ({
      from: pick(req, 'from', 'sender', 'msisdn', 'From', 'mobile'),
      text: pick(req, 'text', 'message', 'body', 'Body', 'msg'),
    }),
  },
};

/** Field definitions for the dashboard, without functions. */
function catalog() {
  return Object.entries(PROVIDERS).map(([key, p]) => ({
    key,
    label: p.label,
    fields: p.fields,
  }));
}

/** Splits submitted credentials into the sealed (secret) part and plain settings. */
function validateCredentials(provider, creds = {}) {
  const p = PROVIDERS[provider];
  if (!p)
    throw Object.assign(new Error('Unknown SMS provider'), { status: 400 });
  const clean = {};
  for (const f of p.fields) {
    const v = creds[f.key];
    if (v != null && String(v).trim() !== '') clean[f.key] = String(v).trim();
    else if (f.required)
      throw Object.assign(new Error(`${f.label} is required`), {
        status: 400,
      });
  }
  if (provider === 'http') {
    if (!/^https?:\/\//i.test(clean.url || ''))
      throw Object.assign(new Error('Request URL must start with https://'), {
        status: 400,
      });
    if (clean.body_format === 'json' && clean.body) {
      try {
        JSON.parse(clean.body.replace(/\{\{\s*\w+\s*\}\}/g, 'x'));
      } catch {
        throw Object.assign(
          new Error('Body template is not valid JSON (placeholders aside)'),
          { status: 400 },
        );
      }
    }
  }
  return clean;
}

module.exports = {
  PROVIDERS,
  catalog,
  validateCredentials,
  isUnicode,
  digits,
};
