'use strict';

/**
 * calendars/worker.js — sends appointment reminders (email, or SMS through the
 * workspace's default SMS provider from Campaigns). Rows are claimed with
 * FOR UPDATE SKIP LOCKED so several instances never send twice.
 */

const { pool } = require('../lib/db');
const logger = require('../utils/logger');
const { ensureSchema } = require('./schema');
const svc = require('./service');

const TICK_MS = 30_000;

async function sendSmsReminder(appt) {
  const campaigns = require('../campaigns/service');
  await require('../campaigns/schema').ensureSchema();
  const provider = await campaigns.resolveProvider(appt.tenant_id, null);
  if (!provider) throw new Error('No SMS provider connected');
  const settings = await campaigns.getSettings(appt.tenant_id);
  const phone = require('../campaigns/render').normalizePhone(
    appt.guest_phone,
    settings.default_country_code,
  );
  if (!phone) throw new Error('No valid phone number on the booking');
  const { rows } = await pool.query(
    `SELECT t.company_name, h.timezone FROM tenants t
       LEFT JOIN calendar_staff_hours h ON h.agent_id = $2 WHERE t.id = $1`,
    [appt.tenant_id, appt.agent_id],
  );
  const when = svc.fmtWhen(
    appt.starts_at,
    appt.guest_timezone || rows[0]?.timezone,
  );
  await campaigns.sendSms(
    provider,
    phone,
    `Reminder: ${appt.title.split(' with ')[0]} with ${rows[0]?.company_name || 'us'} on ${when}. Manage: ${svc.manageUrl(appt)}`,
  );
}

async function tick() {
  try {
    await ensureSchema();
    const client = await pool.connect();
    let due = [];
    try {
      await client.query('BEGIN');
      ({ rows: due } = await client.query(
        `SELECT r.id AS reminder_id, r.channel, r.appointment_id, a.tenant_id
           FROM appointment_reminders r JOIN appointments a ON a.id = r.appointment_id
          WHERE r.status = 'pending' AND r.send_at <= NOW()
          ORDER BY r.send_at LIMIT 20
          FOR UPDATE OF r SKIP LOCKED`,
      ));
      // Mark them first so a crash never sends twice.
      if (due.length)
        await client.query(
          `UPDATE appointment_reminders SET status = 'sent', sent_at = NOW() WHERE id = ANY($1::uuid[])`,
          [due.map((d) => d.reminder_id)],
        );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    for (const row of due) {
      const reminderId = row.reminder_id;
      const a = await svc.appointmentById(row.tenant_id, row.appointment_id);
      try {
        if (
          !a ||
          !['pending', 'confirmed'].includes(a.status) ||
          (row.channel === 'email' && !a.guest_email) ||
          new Date(a.starts_at) < new Date()
        ) {
          await pool.query(
            `UPDATE appointment_reminders SET status = 'skipped' WHERE id = $1`,
            [reminderId],
          );
          continue;
        }
        if (row.channel === 'sms') await sendSmsReminder(a);
        else await svc.notify(a, 'reminder');
      } catch (err) {
        await pool.query(
          `UPDATE appointment_reminders SET status = 'failed', error = $2 WHERE id = $1`,
          [reminderId, String(err.message).slice(0, 500)],
        );
      }
    }
  } catch (err) {
    logger.error({ err: err.message }, 'calendar_worker_error');
  }
}

let timer = null;
function startCalendarWorker() {
  if (timer || process.env.CALENDAR_WORKER === 'off') return;
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
}

module.exports = { startCalendarWorker, tick };
