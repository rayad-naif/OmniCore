'use strict';

/**
 * calendars/schema.js — booking calendars and appointments.
 *
 *   calendar_staff_hours  per staff member: time zone, weekly hours, date overrides,
 *                         personal meeting link (Zoom / Google Meet room)
 *   calendars             a bookable service: duration, buffers, notice, who takes
 *                         it (one person or round robin), location, questions,
 *                         reminders, public slug
 *   calendar_members      staff who take bookings on a calendar
 *   appointments          booked times, with the contact, answers, status and a
 *                         private token for the guest's cancel / reschedule page
 *   appointment_reminders reminders the worker sends (one row per reminder)
 */

const { pool } = require('../lib/db');

let ready = null;

function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `ALTER TABLE visitors ADD COLUMN IF NOT EXISTS phone TEXT;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS source TEXT;

         CREATE TABLE IF NOT EXISTS calendar_staff_hours (
           agent_id     UUID PRIMARY KEY,
           tenant_id    UUID NOT NULL,
           timezone     TEXT NOT NULL DEFAULT 'UTC',
           hours        JSONB NOT NULL DEFAULT '{}',
           overrides    JSONB NOT NULL DEFAULT '{}',
           meeting_link TEXT NOT NULL DEFAULT '',
           updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS calendars (
           id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id          UUID NOT NULL,
           brand_id           UUID,
           name               TEXT NOT NULL,
           slug               TEXT NOT NULL UNIQUE,
           description        TEXT NOT NULL DEFAULT '',
           color              TEXT NOT NULL DEFAULT '#b8892f',
           duration_min       INTEGER NOT NULL DEFAULT 30,
           interval_min       INTEGER NOT NULL DEFAULT 30,
           buffer_before_min  INTEGER NOT NULL DEFAULT 0,
           buffer_after_min   INTEGER NOT NULL DEFAULT 0,
           min_notice_min     INTEGER NOT NULL DEFAULT 120,
           max_days_ahead     INTEGER NOT NULL DEFAULT 60,
           assignment         TEXT NOT NULL DEFAULT 'round_robin'
                              CHECK (assignment IN ('round_robin','single')),
           location_type      TEXT NOT NULL DEFAULT 'staff_link'
                              CHECK (location_type IN ('staff_link','in_person','phone','custom_link')),
           location_value     TEXT NOT NULL DEFAULT '',
           questions          JSONB NOT NULL DEFAULT '[]',
           require_phone      BOOLEAN NOT NULL DEFAULT false,
           auto_confirm       BOOLEAN NOT NULL DEFAULT true,
           reminders          JSONB NOT NULL DEFAULT '[{"minutes":1440,"channel":"email"},{"minutes":60,"channel":"email"}]',
           active             BOOLEAN NOT NULL DEFAULT true,
           created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_calendars_tenant ON calendars (tenant_id);

         CREATE TABLE IF NOT EXISTS calendar_members (
           calendar_id UUID NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
           agent_id    UUID NOT NULL,
           PRIMARY KEY (calendar_id, agent_id)
         );

         CREATE TABLE IF NOT EXISTS appointments (
           id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id     UUID NOT NULL,
           calendar_id   UUID REFERENCES calendars(id) ON DELETE SET NULL,
           agent_id      UUID,
           visitor_id    UUID,
           title         TEXT NOT NULL DEFAULT '',
           guest_name    TEXT NOT NULL DEFAULT '',
           guest_email   TEXT NOT NULL DEFAULT '',
           guest_phone   TEXT NOT NULL DEFAULT '',
           guest_timezone TEXT NOT NULL DEFAULT '',
           starts_at     TIMESTAMPTZ NOT NULL,
           ends_at       TIMESTAMPTZ NOT NULL,
           status        TEXT NOT NULL DEFAULT 'confirmed'
                         CHECK (status IN ('pending','confirmed','cancelled','completed','no_show')),
           location      TEXT NOT NULL DEFAULT '',
           notes         TEXT NOT NULL DEFAULT '',
           answers       JSONB NOT NULL DEFAULT '{}',
           source        TEXT NOT NULL DEFAULT 'booking_page',
           guest_token   TEXT NOT NULL UNIQUE,
           sequence      INTEGER NOT NULL DEFAULT 0,
           cancel_reason TEXT,
           created_by    TEXT,
           created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_appointments_tenant_time ON appointments (tenant_id, starts_at);
         CREATE INDEX IF NOT EXISTS idx_appointments_agent_time ON appointments (agent_id, starts_at)
           WHERE status IN ('pending','confirmed');

         CREATE TABLE IF NOT EXISTS appointment_reminders (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
           channel        TEXT NOT NULL CHECK (channel IN ('email','sms')),
           send_at        TIMESTAMPTZ NOT NULL,
           status         TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending','sent','failed','skipped')),
           error          TEXT,
           sent_at        TIMESTAMPTZ
         );
         CREATE INDEX IF NOT EXISTS idx_appointment_reminders_due ON appointment_reminders (send_at)
           WHERE status = 'pending';`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSchema };
