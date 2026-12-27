'use strict';

/**
 * channels/schema.js — SMS and WhatsApp conversations in the inbox.
 *
 *   conversations.channel           now also 'sms' | 'whatsapp'
 *   conversations.contact_address   the customer's number (+E.164)
 *   conversations.channel_account   { kind: 'sms' | 'twilio_whatsapp' | 'whatsapp_cloud', id }
 *   conversations.last_inbound_at   when the customer last wrote (WhatsApp's 24-hour window)
 *   messages.external_id            the provider's message id (de-duplicates webhook retries)
 *   messages.delivery_status        queued | sent | delivered | read | failed
 *   whatsapp_accounts               WhatsApp Cloud API numbers (token and app secret sealed)
 */

const { pool } = require('../lib/db');

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
         ALTER TABLE conversations ADD CONSTRAINT conversations_channel_check
           CHECK (channel IN ('widget','email','api','sms','whatsapp','messenger','instagram'));
         ALTER TABLE conversations ADD COLUMN IF NOT EXISTS contact_address TEXT;
         ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel_account JSONB NOT NULL DEFAULT '{}';
         ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_inbound_at TIMESTAMPTZ;
         CREATE INDEX IF NOT EXISTS idx_conv_contact ON conversations (tenant_id, channel, contact_address)
           WHERE contact_address IS NOT NULL;
         ALTER TABLE messages ADD COLUMN IF NOT EXISTS external_id TEXT;
         ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_status TEXT;
         ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_error TEXT;
         CREATE INDEX IF NOT EXISTS idx_messages_external ON messages (external_id) WHERE external_id IS NOT NULL;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS phone TEXT;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS source TEXT;
         CREATE TABLE IF NOT EXISTS whatsapp_accounts (
           id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id       UUID NOT NULL,
           brand_id        UUID,
           label           TEXT NOT NULL DEFAULT '',
           phone_number_id TEXT NOT NULL,
           waba_id         TEXT NOT NULL DEFAULT '',
           display_phone   TEXT NOT NULL DEFAULT '',
           secrets_sealed  TEXT NOT NULL,
           verify_token    TEXT NOT NULL,
           inbound_key     TEXT NOT NULL UNIQUE,
           created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_phone ON whatsapp_accounts (phone_number_id);`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSchema };
