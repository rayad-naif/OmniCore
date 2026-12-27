'use strict';

/**
 * campaigns/service.js — data access and sending for campaigns.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const { sealJson, openJson } = require('../lib/secretBox');
const { publicAppUrl } = require('../lib/env');
const email = require('../services/email.service');
const { PROVIDERS, validateCredentials } = require('./providers');
const r = require('./render');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });

// ── Settings ─────────────────────────────────────────────────────────────────
async function getSettings(tenantId) {
  const { rows } = await pool.query(
    `SELECT default_country_code, footer_address, sms_opt_out_text
       FROM campaign_settings WHERE tenant_id = $1`,
    [tenantId],
  );
  return (
    rows[0] || {
      default_country_code: '',
      footer_address: '',
      sms_opt_out_text: 'Reply STOP to opt out',
    }
  );
}

async function saveSettings(tenantId, body = {}) {
  const cur = await getSettings(tenantId);
  const cc = body.default_country_code ?? cur.default_country_code;
  if (cc && !/^\+?\d{1,4}$/.test(String(cc).trim()))
    throw httpError(400, 'Default country code must look like +92');
  const next = {
    default_country_code: cc ? `+${String(cc).replace(/\D/g, '')}` : '',
    footer_address: String(body.footer_address ?? cur.footer_address).slice(
      0,
      500,
    ),
    sms_opt_out_text: String(
      body.sms_opt_out_text ?? cur.sms_opt_out_text,
    ).slice(0, 60),
  };
  await pool.query(
    `INSERT INTO campaign_settings (tenant_id, default_country_code, footer_address, sms_opt_out_text)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id) DO UPDATE SET default_country_code = $2, footer_address = $3,
       sms_opt_out_text = $4, updated_at = NOW()`,
    [
      tenantId,
      next.default_country_code,
      next.footer_address,
      next.sms_opt_out_text,
    ],
  );
  return next;
}

// ── SMS providers ────────────────────────────────────────────────────────────
function publicProvider(row) {
  if (!row) return null;
  const creds = openJson(row.credentials_sealed) || {};
  const fields = PROVIDERS[row.provider]?.fields || [];
  const settings = {};
  for (const f of fields) {
    if (creds[f.key] == null) continue;
    settings[f.key] = f.secret ? '••••••••' : creds[f.key];
  }
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    from_number: row.from_number,
    is_default: row.is_default,
    inbound_key: row.inbound_key,
    settings,
    created_at: row.created_at,
  };
}

async function listProviders(tenantId) {
  const { rows } = await pool.query(
    `SELECT * FROM sms_providers WHERE tenant_id = $1 ORDER BY is_default DESC, created_at`,
    [tenantId],
  );
  return rows.map(publicProvider);
}

async function providerRow(tenantId, id) {
  const { rows } = await pool.query(
    `SELECT * FROM sms_providers WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function saveProvider(tenantId, body, by, id = null) {
  const existing = id ? await providerRow(tenantId, id) : null;
  if (id && !existing) throw httpError(404, 'SMS provider not found');
  const provider = existing?.provider || body.provider;
  // Keep stored secrets when the form sends the mask back unchanged.
  const prev = existing ? openJson(existing.credentials_sealed) || {} : {};
  const submitted = { ...(body.credentials || {}) };
  for (const [k, v] of Object.entries(submitted))
    if (v === '••••••••') submitted[k] = prev[k];
  const creds = validateCredentials(provider, { ...prev, ...submitted });
  const from = String(body.from_number ?? existing?.from_number ?? '').trim();
  if (!from && !creds.messaging_service_sid && provider !== 'http')
    throw httpError(400, 'Sender number or sender ID is required');
  const label = String(
    body.label ?? existing?.label ?? PROVIDERS[provider].label,
  ).slice(0, 80);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: count } = await client.query(
      `SELECT count(*)::int AS n FROM sms_providers WHERE tenant_id = $1`,
      [tenantId],
    );
    const makeDefault =
      body.is_default === true || (!existing && count[0].n === 0);
    if (makeDefault)
      await client.query(
        `UPDATE sms_providers SET is_default = false WHERE tenant_id = $1`,
        [tenantId],
      );
    let row;
    if (existing) {
      ({
        rows: [row],
      } = await client.query(
        `UPDATE sms_providers SET label = $3, from_number = $4, credentials_sealed = $5,
           is_default = CASE WHEN $6 THEN true ELSE is_default END, updated_at = NOW()
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [tenantId, id, label, from, sealJson(creds), makeDefault],
      ));
    } else {
      ({
        rows: [row],
      } = await client.query(
        `INSERT INTO sms_providers (tenant_id, provider, label, from_number, credentials_sealed,
           is_default, inbound_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          tenantId,
          provider,
          label,
          from,
          sealJson(creds),
          makeDefault,
          crypto.randomBytes(18).toString('base64url'),
          by,
        ],
      ));
    }
    await client.query('COMMIT');
    return publicProvider(row);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function deleteProvider(tenantId, id) {
  const { rows } = await pool.query(
    `SELECT 1 FROM campaigns WHERE tenant_id = $1 AND sms_provider_id = $2
       AND status IN ('scheduled','sending') LIMIT 1`,
    [tenantId, id],
  );
  if (rows.length)
    throw httpError(409, 'A scheduled or sending campaign uses this provider');
  const { rowCount } = await pool.query(
    `DELETE FROM sms_providers WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(404, 'SMS provider not found');
}

/** Picks the campaign's provider, or the workspace default. */
async function resolveProvider(tenantId, id) {
  if (id) return providerRow(tenantId, id);
  const { rows } = await pool.query(
    `SELECT * FROM sms_providers WHERE tenant_id = $1 ORDER BY is_default DESC, created_at LIMIT 1`,
    [tenantId],
  );
  return rows[0] || null;
}

async function sendSms(providerRowValue, to, text) {
  const adapter = PROVIDERS[providerRowValue.provider];
  if (!adapter) throw new Error('Unknown SMS provider');
  return adapter.send({
    creds: openJson(providerRowValue.credentials_sealed) || {},
    from: providerRowValue.from_number,
    to,
    text,
  });
}

// ── Audience ─────────────────────────────────────────────────────────────────
function cleanAudience(a = {}) {
  const out = {};
  if (a.brandId && /^[0-9a-f-]{36}$/i.test(a.brandId)) out.brandId = a.brandId;
  const days = Number(a.seenWithinDays);
  if (Number.isFinite(days) && days > 0)
    out.seenWithinDays = Math.min(days, 3650);
  if (['widget', 'import'].includes(a.source)) out.source = a.source;
  return out;
}

/**
 * Contacts that can receive this channel, deduplicated by address.
 * Returns [{ visitor_id, address }].
 */
async function audienceContacts(tenantId, channel, audience) {
  const a = cleanAudience(audience);
  const params = [tenantId];
  const where = ['v.tenant_id = $1'];
  if (channel === 'email')
    where.push(
      `v.email IS NOT NULL AND v.email LIKE '%_@_%' AND v.email_unsubscribed_at IS NULL`,
    );
  else where.push(`v.phone IS NOT NULL AND v.sms_unsubscribed_at IS NULL`);
  if (a.brandId) {
    params.push(a.brandId);
    where.push(`v.brand_id = $${params.length}`);
  }
  if (a.seenWithinDays) {
    params.push(a.seenWithinDays);
    where.push(
      `v.last_seen_at > NOW() - ($${params.length} || ' days')::interval`,
    );
  }
  if (a.source === 'import') where.push(`v.source = 'import'`);
  if (a.source === 'widget') where.push(`v.source IS DISTINCT FROM 'import'`);
  const { rows } = await pool.query(
    `SELECT v.id, v.email, v.phone FROM visitors v WHERE ${where.join(' AND ')}
     ORDER BY v.last_seen_at DESC LIMIT 100000`,
    params,
  );
  const settings = channel === 'sms' ? await getSettings(tenantId) : null;
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const address =
      channel === 'email'
        ? String(row.email).trim().toLowerCase()
        : r.normalizePhone(row.phone, settings.default_country_code);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push({ visitor_id: row.id, address });
  }
  return out;
}

// ── Contacts import ──────────────────────────────────────────────────────────
/**
 * Adds or updates contacts from rows [{ name, email, phone }] for one brand.
 * Matches existing contacts in the workspace by email, then phone.
 */
async function importContacts(tenantId, brandId, rows) {
  const { rows: brand } = await pool.query(
    `SELECT id FROM brands WHERE id = $1 AND tenant_id = $2`,
    [brandId, tenantId],
  );
  if (!brand.length) throw httpError(400, 'Choose a brand for these contacts');
  if (!Array.isArray(rows) || !rows.length)
    throw httpError(400, 'No rows to import');
  if (rows.length > 5000)
    throw httpError(400, 'Import at most 5,000 contacts at a time');

  const settings = await getSettings(tenantId);
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const raw of rows) {
      const name =
        String(raw.name || '')
          .trim()
          .slice(0, 120) || null;
      const mail = String(raw.email || '')
        .trim()
        .toLowerCase();
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? mail : null;
      const phone = raw.phone
        ? r.normalizePhone(raw.phone, settings.default_country_code) || null
        : null;
      if (!validEmail && !phone) {
        skipped++;
        continue;
      }
      const { rows: found } = await client.query(
        `SELECT id FROM visitors WHERE tenant_id = $1
           AND (($2::text IS NOT NULL AND lower(email) = $2) OR ($3::text IS NOT NULL AND phone = $3))
         ORDER BY ($2::text IS NOT NULL AND lower(email) = $2) DESC LIMIT 1`,
        [tenantId, validEmail, phone],
      );
      if (found.length) {
        await client.query(
          `UPDATE visitors SET display_name = COALESCE($2, display_name),
             email = COALESCE($3, email), phone = COALESCE($4, phone)
           WHERE id = $1`,
          [found[0].id, name, validEmail, phone],
        );
        updated++;
      } else {
        await client.query(
          `INSERT INTO visitors (tenant_id, brand_id, session_token, email, display_name, phone, source)
           VALUES ($1,$2,$3,$4,$5,$6,'import')`,
          [
            tenantId,
            brandId,
            `import_${crypto.randomUUID()}`,
            validEmail,
            name,
            phone,
          ],
        );
        created++;
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { created, updated, skipped };
}

// ── Campaigns ────────────────────────────────────────────────────────────────
const EDITABLE = ['draft', 'scheduled'];

function cleanCampaign(body = {}, channel) {
  const out = {};
  if (body.name !== undefined) {
    out.name = String(body.name).trim().slice(0, 160);
    if (!out.name) throw httpError(400, 'Name is required');
  }
  for (const k of ['subject', 'preheader', 'from_name'])
    if (body[k] !== undefined) out[k] = String(body[k]).slice(0, 300);
  if (body.body !== undefined) {
    out.body = String(body.body);
    const max = channel === 'sms' ? 1600 : 500_000;
    if (out.body.length > max)
      throw httpError(
        400,
        channel === 'sms'
          ? 'SMS text is too long (1,600 characters at most)'
          : 'Email body is too large',
      );
  }
  if (body.sms_provider_id !== undefined)
    out.sms_provider_id = body.sms_provider_id || null;
  if (body.audience !== undefined) out.audience = cleanAudience(body.audience);
  return out;
}

async function listCampaigns(tenantId) {
  const { rows } = await pool.query(
    `SELECT id, name, channel, status, subject, scheduled_at, started_at, completed_at,
            total, sent, failed, skipped, created_at, updated_at,
            (SELECT count(*)::int FROM campaign_messages m
              WHERE m.campaign_id = c.id AND m.unsubscribed_at IS NOT NULL) AS unsubscribed
       FROM campaigns c WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 500`,
    [tenantId],
  );
  return rows;
}

async function getCampaign(tenantId, id) {
  const { rows } = await pool.query(
    `SELECT c.*, (SELECT count(*)::int FROM campaign_messages m
                   WHERE m.campaign_id = c.id AND m.unsubscribed_at IS NOT NULL) AS unsubscribed
       FROM campaigns c WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function createCampaign(tenantId, body, by) {
  const channel = body.channel === 'sms' ? 'sms' : 'email';
  const c = cleanCampaign(
    { name: body.name || 'Untitled campaign', ...body },
    channel,
  );
  const { rows } = await pool.query(
    `INSERT INTO campaigns (tenant_id, name, channel, subject, preheader, from_name, body,
       sms_provider_id, audience, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      tenantId,
      c.name,
      channel,
      c.subject || '',
      c.preheader || '',
      c.from_name || '',
      c.body || '',
      c.sms_provider_id || null,
      JSON.stringify(c.audience || {}),
      by,
    ],
  );
  return rows[0];
}

async function updateCampaign(tenantId, id, body) {
  const cur = await getCampaign(tenantId, id);
  if (!cur) throw httpError(404, 'Campaign not found');
  if (!EDITABLE.includes(cur.status))
    throw httpError(409, 'Only draft or scheduled campaigns can be edited');
  const c = cleanCampaign(body, cur.channel);
  const keys = Object.keys(c);
  if (!keys.length) return cur;
  const sets = keys.map((k, i) => `${k} = $${i + 3}`);
  const { rows } = await pool.query(
    `UPDATE campaigns SET ${sets.join(', ')}, updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2 RETURNING *`,
    [
      tenantId,
      id,
      ...keys.map((k) => (k === 'audience' ? JSON.stringify(c[k]) : c[k])),
    ],
  );
  return rows[0];
}

async function deleteCampaign(tenantId, id) {
  const { rowCount } = await pool.query(
    `DELETE FROM campaigns WHERE tenant_id = $1 AND id = $2 AND status IN ('draft','cancelled','completed','failed')`,
    [tenantId, id],
  );
  if (!rowCount) throw httpError(409, 'Cancel the campaign before deleting it');
}

async function duplicateCampaign(tenantId, id, by) {
  const cur = await getCampaign(tenantId, id);
  if (!cur) throw httpError(404, 'Campaign not found');
  return createCampaign(
    tenantId,
    {
      ...cur,
      name: `${cur.name} (copy)`.slice(0, 160),
      audience: cur.audience,
    },
    by,
  );
}

/** Checks a campaign is complete enough to send. Returns the problems. */
async function readinessProblems(tenantId, c) {
  const problems = [];
  if (!c.body.trim()) problems.push('Write the message');
  if (c.channel === 'email') {
    if (!c.subject.trim()) problems.push('Add a subject line');
    const smtp = await email.getTenantSmtpConfig(tenantId).catch(() => null);
    if (!smtp)
      problems.push(
        'Set up and enable your workspace email (SMTP) under Email / SMTP first',
      );
    const s = await getSettings(tenantId);
    if (!s.footer_address.trim())
      problems.push(
        'Add your business postal address under Campaign settings (required in marketing email)',
      );
  } else {
    const p = await resolveProvider(tenantId, c.sms_provider_id);
    if (!p) problems.push('Connect an SMS provider first');
  }
  return problems;
}

/**
 * Sends a campaign now or at `scheduledAt`. The recipient list is taken when
 * sending starts (so contacts added in between are included).
 */
async function scheduleCampaign(tenantId, id, scheduledAt, baseUrl) {
  const c = await getCampaign(tenantId, id);
  if (!c) throw httpError(404, 'Campaign not found');
  if (!EDITABLE.includes(c.status))
    throw httpError(409, 'This campaign has already been sent');
  const problems = await readinessProblems(tenantId, c);
  if (problems.length) throw httpError(400, problems.join('. '));
  let when = new Date();
  if (scheduledAt) {
    when = new Date(scheduledAt);
    if (Number.isNaN(when.getTime())) throw httpError(400, 'Invalid date');
    if (when.getTime() < Date.now() - 60_000)
      throw httpError(400, 'Pick a time in the future');
  }
  const { rows } = await pool.query(
    `UPDATE campaigns SET status = 'scheduled', scheduled_at = $3, base_url = $4,
       last_error = NULL, updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2 RETURNING *`,
    [tenantId, id, when, baseUrl || ''],
  );
  return rows[0];
}

async function cancelCampaign(tenantId, id) {
  const { rows } = await pool.query(
    `UPDATE campaigns SET status = CASE WHEN status = 'scheduled' AND started_at IS NULL
                                        THEN 'draft' ELSE 'cancelled' END,
       scheduled_at = CASE WHEN status = 'scheduled' THEN NULL ELSE scheduled_at END,
       updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2 AND status IN ('scheduled','sending') RETURNING *`,
    [tenantId, id],
  );
  if (!rows.length)
    throw httpError(409, 'Only scheduled or sending campaigns can be stopped');
  await pool.query(
    `UPDATE campaign_messages SET status = 'skipped', error = 'Campaign cancelled'
     WHERE campaign_id = $1 AND status = 'queued'`,
    [id],
  );
  await refreshTotals(id);
  return rows[0];
}

async function listMessages(tenantId, id, status) {
  const params = [tenantId, id];
  let filter = '';
  if (['queued', 'sending', 'sent', 'failed', 'skipped'].includes(status)) {
    params.push(status);
    filter = `AND m.status = $3`;
  }
  const { rows } = await pool.query(
    `SELECT m.id, m.address, m.status, m.error, m.sent_at, m.unsubscribed_at, v.display_name
       FROM campaign_messages m LEFT JOIN visitors v ON v.id = m.visitor_id
      WHERE m.tenant_id = $1 AND m.campaign_id = $2 ${filter}
      ORDER BY m.created_at LIMIT 1000`,
    params,
  );
  return rows;
}

async function refreshTotals(campaignId) {
  await pool.query(
    `UPDATE campaigns c SET
       total   = s.total, sent = s.sent, failed = s.failed, skipped = s.skipped, updated_at = NOW()
     FROM (SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE status = 'sent')::int AS sent,
                  count(*) FILTER (WHERE status = 'failed')::int AS failed,
                  count(*) FILTER (WHERE status = 'skipped')::int AS skipped
             FROM campaign_messages WHERE campaign_id = $1) s
     WHERE c.id = $1`,
    [campaignId],
  );
}

// ── Rendering one message ────────────────────────────────────────────────────
async function contactFor(visitorId) {
  if (!visitorId) return {};
  const { rows } = await pool.query(
    `SELECT v.display_name, v.email, v.phone, b.brand_name
       FROM visitors v LEFT JOIN brands b ON b.id = v.brand_id WHERE v.id = $1`,
    [visitorId],
  );
  return rows[0] || {};
}

function unsubscribeUrl(c, messageId) {
  const base = (publicAppUrl() || c.base_url || '').replace(/\/+$/, '');
  return `${base}/api/campaigns/u/${r.unsubscribeToken(messageId)}`;
}

/** Builds the email for one recipient. */
function buildEmail(c, settings, contact, messageId) {
  const unsub = messageId ? unsubscribeUrl(c, messageId) : '#';
  const vars = r.contactVars(contact, { unsubscribe_url: unsub });
  const bodyHtml = r.fill(c.body, vars, { html: true });
  const footerHtml = [
    settings.footer_address ? r.escapeHtml(settings.footer_address) : '',
    `You are receiving this because you are in contact with us. <a href="${r.escapeHtml(unsub)}" style="color:#6b7280;">Unsubscribe</a>`,
  ]
    .filter(Boolean)
    .join('<br>');
  const html = r.emailLayout({
    bodyHtml,
    preheader: r.fill(c.preheader, vars),
    footerHtml,
  });
  return {
    subject: r.fill(c.subject, vars),
    html,
    text: `${r.htmlToText(bodyHtml)}\n\n--\n${settings.footer_address}\nUnsubscribe: ${unsub}`,
    unsubscribeUrl: unsub,
  };
}

/** Builds the SMS text for one recipient. */
function buildSms(c, settings, contact) {
  const text = r.fill(c.body, r.contactVars(contact)).trim();
  const optOut = String(settings.sms_opt_out_text || '').trim();
  return optOut && !text.toLowerCase().includes('stop')
    ? `${text}\n${optOut}`
    : text;
}

/** Sends a test of a campaign to one address (not counted in the totals). */
async function sendTest(tenantId, id, to) {
  const c = await getCampaign(tenantId, id);
  if (!c) throw httpError(404, 'Campaign not found');
  const settings = await getSettings(tenantId);
  const sample = {
    display_name: 'Sam Lee',
    email: 'sam@example.com',
    phone: '+10000000000',
    brand_name: 'Your brand',
  };
  if (c.channel === 'email') {
    const addr = String(to || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr))
      throw httpError(400, 'Enter an email address for the test');
    const cfg = await email.getTenantSmtpConfig(tenantId).catch(() => null);
    if (!cfg)
      throw httpError(
        400,
        'Set up and enable your workspace email (SMTP) first',
      );
    const m = buildEmail(c, settings, sample, null);
    await email.buildTransporter(cfg).sendMail({
      from: { name: c.from_name || '', address: email.fromAddress(cfg) },
      to: addr,
      subject: `[Test] ${m.subject}`,
      html: m.html,
      text: m.text,
    });
    return { to: addr };
  }
  const phone = r.normalizePhone(to, settings.default_country_code);
  if (!phone) throw httpError(400, 'Enter a phone number for the test');
  const p = await resolveProvider(tenantId, c.sms_provider_id);
  if (!p) throw httpError(400, 'Connect an SMS provider first');
  const res = await sendSms(p, phone, buildSms(c, settings, sample));
  return { to: phone, id: res.id };
}

async function testProvider(tenantId, id, to) {
  const p = await providerRow(tenantId, id);
  if (!p) throw httpError(404, 'SMS provider not found');
  const settings = await getSettings(tenantId);
  const phone = r.normalizePhone(to, settings.default_country_code);
  if (!phone) throw httpError(400, 'Enter a phone number for the test');
  const res = await sendSms(p, phone, 'Test message from OmniCore. It works!');
  return { to: phone, id: res.id };
}

// ── Opt-outs ─────────────────────────────────────────────────────────────────
/** Unsubscribes the recipient of a campaign message. Returns its address. */
async function unsubscribeMessage(messageId) {
  const { rows } = await pool.query(
    `UPDATE campaign_messages m SET unsubscribed_at = COALESCE(m.unsubscribed_at, NOW())
       FROM campaigns c WHERE m.id = $1 AND c.id = m.campaign_id
     RETURNING m.tenant_id, m.address, c.channel`,
    [messageId],
  );
  const row = rows[0];
  if (!row) return null;
  const col =
    row.channel === 'email' ? 'email_unsubscribed_at' : 'sms_unsubscribed_at';
  const match = row.channel === 'email' ? 'lower(email) = $2' : 'phone = $2';
  await pool.query(
    `UPDATE visitors SET ${col} = COALESCE(${col}, NOW()) WHERE tenant_id = $1 AND ${match}`,
    [row.tenant_id, row.address],
  );
  return row;
}

/** Handles STOP/START replies. Returns 'stop', 'start' or null. */
async function handleInboundSms(inboundKey, from, text) {
  const kw = r.keyword(text);
  if (!kw) return null;
  const { rows } = await pool.query(
    `SELECT tenant_id FROM sms_providers WHERE inbound_key = $1`,
    [inboundKey],
  );
  if (!rows.length) return null;
  const tenantId = rows[0].tenant_id;
  const settings = await getSettings(tenantId);
  const phone = r.normalizePhone(from, settings.default_country_code);
  if (!phone) return null;
  await pool.query(
    kw === 'stop'
      ? `UPDATE visitors SET sms_unsubscribed_at = COALESCE(sms_unsubscribed_at, NOW())
           WHERE tenant_id = $1 AND phone = $2`
      : `UPDATE visitors SET sms_unsubscribed_at = NULL WHERE tenant_id = $1 AND phone = $2`,
    [tenantId, phone],
  );
  return kw;
}

module.exports = {
  httpError,
  getSettings,
  saveSettings,
  listProviders,
  providerRow,
  saveProvider,
  deleteProvider,
  resolveProvider,
  sendSms,
  cleanAudience,
  audienceContacts,
  importContacts,
  listCampaigns,
  getCampaign,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  duplicateCampaign,
  readinessProblems,
  scheduleCampaign,
  cancelCampaign,
  listMessages,
  refreshTotals,
  contactFor,
  buildEmail,
  buildSms,
  sendTest,
  testProvider,
  unsubscribeMessage,
  handleInboundSms,
};
