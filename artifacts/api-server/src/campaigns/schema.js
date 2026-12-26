'use strict';

/**
 * campaigns/schema.js — tables for email and SMS campaigns.
 *
 *   visitors (+columns)  phone, email/sms opt-out times, source (widget, import)
 *   campaign_settings    per workspace: default country code, email footer address,
 *                        SMS opt-out text
 *   sms_providers        SMS accounts a workspace connected (credentials sealed)
 *   campaigns            one email or SMS campaign: content, audience, status, totals
 *   campaign_messages    one row per recipient, snapshot at send time; the worker
 *                        claims them with FOR UPDATE SKIP LOCKED and a lease
 */

const { pool } = require('../lib/db');

let ready = null;

function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `ALTER TABLE visitors ADD COLUMN IF NOT EXISTS phone TEXT;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS email_unsubscribed_at TIMESTAMPTZ;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS sms_unsubscribed_at TIMESTAMPTZ;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS source TEXT;
         CREATE INDEX IF NOT EXISTS idx_visitors_tenant_phone ON visitors (tenant_id, phone) WHERE phone IS NOT NULL;
         CREATE INDEX IF NOT EXISTS idx_visitors_tenant_email ON visitors (tenant_id, lower(email)) WHERE email IS NOT NULL;

         CREATE TABLE IF NOT EXISTS campaign_settings (
           tenant_id            UUID PRIMARY KEY,
           default_country_code TEXT NOT NULL DEFAULT '',
           footer_address       TEXT NOT NULL DEFAULT '',
           sms_opt_out_text     TEXT NOT NULL DEFAULT 'Reply STOP to opt out',
           updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS sms_providers (
           id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id          UUID NOT NULL,
           provider           TEXT NOT NULL,
           label              TEXT NOT NULL DEFAULT '',
           from_number        TEXT NOT NULL DEFAULT '',
           credentials_sealed TEXT,
           is_default         BOOLEAN NOT NULL DEFAULT false,
           inbound_key        TEXT NOT NULL UNIQUE,
           created_by         TEXT,
           created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_sms_providers_tenant ON sms_providers (tenant_id);

         CREATE TABLE IF NOT EXISTS campaigns (
           id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id       UUID NOT NULL,
           name            TEXT NOT NULL,
           channel         TEXT NOT NULL CHECK (channel IN ('email','sms')),
           status          TEXT NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','scheduled','sending','completed','cancelled','failed')),
           subject         TEXT NOT NULL DEFAULT '',
           preheader       TEXT NOT NULL DEFAULT '',
           from_name       TEXT NOT NULL DEFAULT '',
           body            TEXT NOT NULL DEFAULT '',
           sms_provider_id UUID,
           audience        JSONB NOT NULL DEFAULT '{}',
           scheduled_at    TIMESTAMPTZ,
           started_at      TIMESTAMPTZ,
           completed_at    TIMESTAMPTZ,
           total           INTEGER NOT NULL DEFAULT 0,
           sent            INTEGER NOT NULL DEFAULT 0,
           failed          INTEGER NOT NULL DEFAULT 0,
           skipped         INTEGER NOT NULL DEFAULT 0,
           last_error      TEXT,
           base_url        TEXT NOT NULL DEFAULT '',
           created_by      TEXT,
           created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_campaigns_tenant ON campaigns (tenant_id, created_at DESC);
         CREATE INDEX IF NOT EXISTS idx_campaigns_due ON campaigns (status, scheduled_at)
           WHERE status IN ('scheduled','sending');

         CREATE TABLE IF NOT EXISTS campaign_messages (
           id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           campaign_id         UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
           tenant_id           UUID NOT NULL,
           visitor_id          UUID,
           address             TEXT NOT NULL,
           status              TEXT NOT NULL DEFAULT 'queued'
                               CHECK (status IN ('queued','sending','sent','failed','skipped')),
           attempts            INTEGER NOT NULL DEFAULT 0,
           error               TEXT,
           provider_message_id TEXT,
           locked_until        TIMESTAMPTZ,
           sent_at             TIMESTAMPTZ,
           unsubscribed_at     TIMESTAMPTZ,
           created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           UNIQUE (campaign_id, address)
         );
         CREATE INDEX IF NOT EXISTS idx_campaign_messages_pending ON campaign_messages (campaign_id, status)
           WHERE status IN ('queued','sending');`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSchema };
