'use strict';

/**
 * meta/graph.js — Meta Graph API: Facebook Login, Messenger, Instagram
 * messaging, Lead Ads and the Marketing API (Ads Manager).
 *
 * META_GRAPH_URL / META_DIALOG_URL override the API and login bases (tests
 * point them at a local server).
 */

const base = () =>
  (process.env.META_GRAPH_URL || 'https://graph.facebook.com/v21.0').replace(
    /\/+$/,
    '',
  );
const dialogBase = () =>
  (
    process.env.META_DIALOG_URL || 'https://www.facebook.com/v21.0/dialog/oauth'
  ).replace(/\/+$/, '');
const TIMEOUT_MS = 20_000;

/** What OmniCore asks Facebook for when a workspace connects. */
const SCOPES = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_manage_messages',
  'leads_retrieval',
  'ads_read',
  'ads_management',
  'business_management',
];

function loginUrl({ appId, redirectUri, state }) {
  const q = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    response_type: 'code',
    scope: SCOPES.join(','),
  });
  return `${dialogBase()}?${q}`;
}

async function graph(path, { token, method = 'GET', body, query } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const qs = query
    ? `${path.includes('?') ? '&' : '?'}${new URLSearchParams(query)}`
    : '';
  try {
    const res = await fetch(`${base()}${path}${qs}`, {
      method,
      signal: ctrl.signal,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
    if (!res.ok || json?.error) {
      const e = json?.error;
      const msg =
        e?.error_user_msg ||
        e?.message ||
        `Facebook request failed (${res.status})`;
      throw Object.assign(new Error(msg), {
        status: res.status,
        code: e?.code,
        subcode: e?.error_subcode,
      });
    }
    return json;
  } catch (err) {
    if (err.name === 'AbortError')
      throw new Error('Facebook did not respond in time');
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/** Follows paging.next for list endpoints (capped). */
async function all(path, opts = {}, max = 500) {
  const out = [];
  let json = await graph(path, opts);
  for (;;) {
    out.push(...(json?.data || []));
    const next = json?.paging?.cursors?.after;
    if (!json?.paging?.next || !next || out.length >= max) break;
    json = await graph(path, {
      ...opts,
      query: { ...(opts.query || {}), after: next },
    });
  }
  return out.slice(0, max);
}

// ── Login ────────────────────────────────────────────────────────────────────
async function exchangeCode({ appId, appSecret, redirectUri, code }) {
  const short = await graph('/oauth/access_token', {
    query: {
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: redirectUri,
      code,
    },
  });
  const long = await graph('/oauth/access_token', {
    query: {
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: short.access_token,
    },
  });
  return {
    token: long.access_token,
    expiresIn: Number(long.expires_in) || null,
  };
}

const me = (token) => graph('/me', { token, query: { fields: 'id,name' } });
const pages = (token) =>
  all('/me/accounts', {
    token,
    query: {
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      limit: '100',
    },
  });
const adAccounts = (token) =>
  all('/me/adaccounts', {
    token,
    query: { fields: 'account_id,name,currency,account_status', limit: '100' },
  });

const SUBSCRIBED_FIELDS =
  'messages,messaging_postbacks,message_deliveries,message_reads,leadgen';
const subscribePage = (pageId, pageToken) =>
  graph(`/${encodeURIComponent(pageId)}/subscribed_apps`, {
    token: pageToken,
    method: 'POST',
    query: { subscribed_fields: SUBSCRIBED_FIELDS },
  });
const unsubscribePage = (pageId, pageToken) =>
  graph(`/${encodeURIComponent(pageId)}/subscribed_apps`, {
    token: pageToken,
    method: 'DELETE',
  });

// ── Webhooks ─────────────────────────────────────────────────────────────────
const ATTACHMENT_LABEL = {
  image: '📷 Photo',
  video: '🎬 Video',
  audio: '🎤 Voice message',
  file: '📎 File',
  share: '🔗 Shared post',
  story_mention: '📣 Mentioned you in their story',
  ig_reel: '🎬 Reel',
  reel: '🎬 Reel',
  fallback: '🔗 Link',
};

/** Inbox text for one incoming Messenger / Instagram message. */
function messageText(m) {
  const parts = [];
  if (m.text) parts.push(String(m.text));
  for (const a of Array.isArray(m.attachments) ? m.attachments : []) {
    const label = ATTACHMENT_LABEL[a.type] || '📎 Attachment';
    const url = a.payload?.url;
    parts.push(url && /^https:\/\//i.test(url) ? `${label}: ${url}` : label);
  }
  if (m.reply_to?.story) parts.unshift('(Replied to your story)');
  return parts.join('\n');
}

/**
 * Flattens a webhook delivery.
 *   messages:   [{ channel, accountId, sender, mid, text }]
 *   deliveries: [{ channel, accountId, sender, mids }]
 *   reads:      [{ channel, accountId, sender, watermark }]
 *   leads:      [{ pageId, leadgenId, formId, adId }]
 */
function parseWebhook(body) {
  const out = { messages: [], deliveries: [], reads: [], leads: [] };
  const channel =
    body?.object === 'instagram'
      ? 'instagram'
      : body?.object === 'page'
        ? 'messenger'
        : null;
  if (!channel) return out;
  for (const entry of Array.isArray(body.entry) ? body.entry : []) {
    const accountId = String(entry.id || '');
    for (const ev of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const sender = String(ev.sender?.id || '');
      if (!sender || sender === accountId) continue;
      if (ev.message && !ev.message.is_echo && !ev.message.is_deleted) {
        const text = messageText(ev.message);
        if (text)
          out.messages.push({
            channel,
            accountId,
            sender,
            mid: String(ev.message.mid || ''),
            text,
          });
      } else if (ev.postback) {
        out.messages.push({
          channel,
          accountId,
          sender,
          mid: String(ev.postback.mid || ''),
          text: String(
            ev.postback.title || ev.postback.payload || 'Button tapped',
          ),
        });
      } else if (ev.delivery) {
        out.deliveries.push({
          channel,
          accountId,
          sender,
          mids: (ev.delivery.mids || []).map(String),
        });
      } else if (ev.read) {
        out.reads.push({
          channel,
          accountId,
          sender,
          watermark:
            Number(ev.read.watermark) || Number(ev.timestamp) || Date.now(),
        });
      }
    }
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      if (change.field !== 'leadgen') continue;
      const v = change.value || {};
      if (!v.leadgen_id) continue;
      out.leads.push({
        pageId: String(v.page_id || accountId),
        leadgenId: String(v.leadgen_id),
        formId: String(v.form_id || ''),
        adId: String(v.ad_id || ''),
      });
    }
  }
  return out;
}

// ── Messaging ────────────────────────────────────────────────────────────────
async function profileName(channel, userId, pageToken) {
  try {
    const fields =
      channel === 'instagram' ? 'name,username' : 'first_name,last_name';
    const p = await graph(`/${encodeURIComponent(userId)}`, {
      token: pageToken,
      query: { fields },
    });
    if (channel === 'instagram')
      return p.name || (p.username ? `@${p.username}` : '');
    return [p.first_name, p.last_name].filter(Boolean).join(' ');
  } catch {
    return '';
  }
}

/**
 * Sends one message from a Page (Messenger) or its Instagram account.
 * humanAgent: outside the standard 24 hours, send with the HUMAN_AGENT tag.
 */
async function sendMessage({
  pageId,
  pageToken,
  recipient,
  message,
  humanAgent,
}) {
  const json = await graph(`/${encodeURIComponent(pageId)}/messages`, {
    token: pageToken,
    method: 'POST',
    body: {
      recipient: { id: recipient },
      ...(humanAgent
        ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
        : { messaging_type: 'RESPONSE' }),
      message,
    },
  });
  if (!json?.message_id)
    throw new Error('Facebook did not return a message id');
  return { id: json.message_id };
}

// ── Lead Ads ─────────────────────────────────────────────────────────────────
const getLead = (leadgenId, pageToken) =>
  graph(`/${encodeURIComponent(leadgenId)}`, {
    token: pageToken,
    query: {
      fields: 'created_time,field_data,ad_id,ad_name,form_id,campaign_name',
    },
  });

/** Picks name, email and phone out of a lead form's answers. */
function leadFields(fieldData = []) {
  const answers = {};
  for (const f of Array.isArray(fieldData) ? fieldData : []) {
    const v = Array.isArray(f.values)
      ? f.values.join(', ')
      : String(f.values ?? '');
    if (f.name) answers[String(f.name).slice(0, 80)] = v.slice(0, 1000);
  }
  const get = (...keys) => keys.map((k) => answers[k]).find((v) => v) || '';
  const name =
    get('full_name', 'name') ||
    [get('first_name'), get('last_name')].filter(Boolean).join(' ');
  return {
    name,
    email: get('email', 'work_email').toLowerCase(),
    phone: get('phone_number', 'phone', 'mobile_number'),
    answers,
  };
}

// ── Ads Manager ──────────────────────────────────────────────────────────────
const PRESETS = [
  'today',
  'yesterday',
  'last_7d',
  'last_14d',
  'last_30d',
  'this_month',
  'last_month',
  'maximum',
];
const METRICS = 'spend,impressions,reach,clicks,ctr,cpc,actions';
const LEAD_ACTIONS = [
  'lead',
  'onsite_conversion.lead_grouped',
  'leadgen_grouped',
  'offsite_conversion.fb_pixel_lead',
];

function metrics(row = {}) {
  const actions = Array.isArray(row.actions) ? row.actions : [];
  const leads = actions
    .filter((a) => LEAD_ACTIONS.includes(a.action_type))
    .reduce((m, a) => Math.max(m, Number(a.value) || 0), 0);
  const n = (v) => (v == null || v === '' ? 0 : Number(v));
  return {
    spend: n(row.spend),
    impressions: n(row.impressions),
    reach: n(row.reach),
    clicks: n(row.clicks),
    ctr: n(row.ctr),
    cpc: n(row.cpc),
    leads,
  };
}

async function accountOverview(token, accountId, preset) {
  const act = `act_${encodeURIComponent(accountId)}`;
  const [summary, campaigns] = await Promise.all([
    graph(`/${act}/insights`, {
      token,
      query: { fields: METRICS, date_preset: preset },
    }),
    all(`/${act}/campaigns`, {
      token,
      query: {
        fields: `id,name,objective,status,effective_status,daily_budget,lifetime_budget,insights.date_preset(${preset}){${METRICS}}`,
        limit: '100',
      },
    }),
  ]);
  return {
    totals: metrics(summary?.data?.[0]),
    campaigns: campaigns.map((c) => ({
      id: String(c.id),
      name: c.name || '',
      objective: c.objective || '',
      status: c.status || '',
      effective_status: c.effective_status || '',
      daily_budget: c.daily_budget != null ? Number(c.daily_budget) : null,
      lifetime_budget:
        c.lifetime_budget != null ? Number(c.lifetime_budget) : null,
      ...metrics(c.insights?.data?.[0]),
    })),
  };
}

const campaignAccount = (token, campaignId) =>
  graph(`/${encodeURIComponent(campaignId)}`, {
    token,
    query: { fields: 'account_id' },
  });
const updateCampaign = (token, campaignId, changes) =>
  graph(`/${encodeURIComponent(campaignId)}`, {
    token,
    method: 'POST',
    body: changes,
  });

module.exports = {
  SCOPES,
  loginUrl,
  graph,
  exchangeCode,
  me,
  pages,
  adAccounts,
  subscribePage,
  unsubscribePage,
  messageText,
  parseWebhook,
  profileName,
  sendMessage,
  getLead,
  leadFields,
  PRESETS,
  metrics,
  accountOverview,
  campaignAccount,
  updateCampaign,
};
