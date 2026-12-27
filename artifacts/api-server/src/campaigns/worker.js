'use strict';

/**
 * campaigns/worker.js — sends campaign messages in the background.
 *
 * Every few seconds:
 *   1. Scheduled campaigns that are due take their recipient list (a snapshot of
 *      the audience) and move to 'sending'.
 *   2. Queued messages are claimed in small batches with FOR UPDATE SKIP LOCKED
 *      and a lease, so several API instances and restarts never send twice.
 *      A message whose lease expired (instance died mid-send) is retried.
 *   3. A campaign with nothing left to send is marked completed.
 *
 * Sends are paced (SMS ≈ 5/s, email ≈ 10/s per instance) to stay inside
 * typical provider limits.
 */

const { pool } = require('../lib/db');
const logger = require('../utils/logger');
const email = require('../services/email.service');
const { ensureSchema } = require('./schema');
const svc = require('./service');

const TICK_MS = 5_000;
const BATCH = 25;
const LEASE_SECONDS = 120;
const MAX_ATTEMPTS = 3;
const PACE_MS = { sms: 200, email: 100 };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

/** Moves due scheduled campaigns to 'sending' and snapshots their recipients. */
async function startDueCampaigns() {
  const { rows } = await pool.query(
    `SELECT id, tenant_id, channel, audience FROM campaigns
      WHERE status = 'scheduled' AND scheduled_at <= NOW()
      ORDER BY scheduled_at LIMIT 5`,
  );
  for (const c of rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Claim it: only one instance starts a given campaign.
      const { rowCount } = await client.query(
        `UPDATE campaigns SET status = 'sending', started_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND status = 'scheduled'`,
        [c.id],
      );
      if (!rowCount) {
        await client.query('ROLLBACK');
        continue;
      }
      const recipients = await svc.audienceContacts(
        c.tenant_id,
        c.channel,
        c.audience,
      );
      if (recipients.length) {
        await client.query(
          `INSERT INTO campaign_messages (campaign_id, tenant_id, visitor_id, address)
           SELECT $1, $2, x.visitor_id, x.address
             FROM unnest($3::uuid[], $4::text[]) AS x(visitor_id, address)
           ON CONFLICT (campaign_id, address) DO NOTHING`,
          [
            c.id,
            c.tenant_id,
            recipients.map((x) => x.visitor_id),
            recipients.map((x) => x.address),
          ],
        );
      }
      await client.query('COMMIT');
      await svc.refreshTotals(c.id);
      logger.info(
        { campaignId: c.id, recipients: recipients.length },
        'campaign_started',
      );
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      logger.error(
        { err: err.message, campaignId: c.id },
        'campaign_start_failed',
      );
      await pool
        .query(
          `UPDATE campaigns SET status = 'failed', last_error = $2, updated_at = NOW() WHERE id = $1`,
          [c.id, err.message.slice(0, 500)],
        )
        .catch(() => {});
    } finally {
      client.release();
    }
  }
}

/** Claims a batch of messages for one sending campaign. */
async function claim(campaignId) {
  const { rows } = await pool.query(
    `UPDATE campaign_messages SET status = 'sending', attempts = attempts + 1,
            locked_until = NOW() + ($2 || ' seconds')::interval
      WHERE id IN (
        SELECT id FROM campaign_messages
         WHERE campaign_id = $1
           AND (status = 'queued' OR (status = 'sending' AND locked_until < NOW()))
         ORDER BY created_at
         LIMIT $3
         FOR UPDATE SKIP LOCKED)
     RETURNING id, visitor_id, address, attempts`,
    [campaignId, LEASE_SECONDS, BATCH],
  );
  return rows;
}

async function finish(id, fields) {
  await pool.query(
    `UPDATE campaign_messages SET status = $2, error = $3, provider_message_id = $4,
            sent_at = CASE WHEN $2 = 'sent' THEN NOW() ELSE sent_at END, locked_until = NULL
      WHERE id = $1`,
    [id, fields.status, fields.error || null, fields.providerId || null],
  );
}

/** Sends one batch of a campaign. Returns the number of messages handled. */
async function sendBatch(c) {
  const batch = await claim(c.id);
  if (!batch.length) return 0;
  const settings = await svc.getSettings(c.tenant_id);

  let smtp = null;
  let transporter = null;
  let provider = null;
  let setupError = null;
  if (c.channel === 'email') {
    smtp = await email.getTenantSmtpConfig(c.tenant_id).catch(() => null);
    if (smtp) transporter = email.buildTransporter(smtp);
    else setupError = 'Workspace email (SMTP) is not set up or is disabled';
  } else {
    provider = await svc.resolveProvider(c.tenant_id, c.sms_provider_id);
    if (!provider) setupError = 'The SMS provider was removed';
  }

  try {
    for (const m of batch) {
      // Stop promptly if the campaign was cancelled meanwhile.
      const { rows: st } = await pool.query(
        `SELECT status FROM campaigns WHERE id = $1`,
        [c.id],
      );
      if (st[0]?.status !== 'sending') {
        await pool.query(
          `UPDATE campaign_messages SET status = 'skipped', error = 'Campaign cancelled', locked_until = NULL
            WHERE campaign_id = $1 AND status IN ('queued','sending')`,
          [c.id],
        );
        return batch.length;
      }
      if (setupError) {
        await finish(m.id, { status: 'failed', error: setupError });
        continue;
      }
      // Respect opt-outs that happened after the list was taken.
      const contact = await svc.contactFor(m.visitor_id);
      const optedOut = await pool.query(
        c.channel === 'email'
          ? `SELECT 1 FROM visitors WHERE tenant_id = $1 AND lower(email) = $2 AND email_unsubscribed_at IS NOT NULL LIMIT 1`
          : `SELECT 1 FROM visitors WHERE tenant_id = $1 AND phone = $2 AND sms_unsubscribed_at IS NOT NULL LIMIT 1`,
        [c.tenant_id, m.address],
      );
      if (optedOut.rows.length) {
        await finish(m.id, { status: 'skipped', error: 'Unsubscribed' });
        continue;
      }
      try {
        if (c.channel === 'email') {
          const msg = svc.buildEmail(c, settings, contact, m.id);
          const info = await transporter.sendMail({
            from: { name: c.from_name || '', address: email.fromAddress(smtp) },
            to: m.address,
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            headers: {
              'List-Unsubscribe': `<${msg.unsubscribeUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          });
          await finish(m.id, { status: 'sent', providerId: info?.messageId });
        } else {
          const text = svc.buildSms(c, settings, contact);
          const res = await svc.sendSms(provider, m.address, text);
          await finish(m.id, { status: 'sent', providerId: res.id });
        }
      } catch (err) {
        const final =
          m.attempts >= MAX_ATTEMPTS ||
          (err.status && err.status < 500 && err.status !== 429);
        await finish(m.id, {
          status: final ? 'failed' : 'queued',
          error: String(err.message || err).slice(0, 500),
        });
      }
      await sleep(PACE_MS[c.channel]);
    }
  } finally {
    transporter?.close?.();
  }
  return batch.length;
}

async function completeFinished() {
  const { rows } = await pool.query(
    `UPDATE campaigns c SET status = 'completed', completed_at = NOW(), updated_at = NOW()
      WHERE c.status = 'sending'
        AND NOT EXISTS (SELECT 1 FROM campaign_messages m
                         WHERE m.campaign_id = c.id AND m.status IN ('queued','sending'))
     RETURNING id`,
  );
  for (const { id } of rows) {
    await svc.refreshTotals(id);
    logger.info({ campaignId: id }, 'campaign_completed');
  }
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    await ensureSchema();
    await startDueCampaigns();
    const { rows } = await pool.query(
      `SELECT * FROM campaigns WHERE status = 'sending' ORDER BY started_at LIMIT 10`,
    );
    for (const c of rows) {
      const n = await sendBatch(c);
      if (n) await svc.refreshTotals(c.id);
    }
    await completeFinished();
  } catch (err) {
    logger.error({ err: err.message }, 'campaign_worker_error');
  } finally {
    running = false;
  }
}

let timer = null;
function startCampaignWorker() {
  if (timer || process.env.CAMPAIGN_WORKER === 'off') return;
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  logger.info('campaign_worker_started');
}

module.exports = { startCampaignWorker, tick, sendBatch, startDueCampaigns };
