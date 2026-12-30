'use strict';

/**
 * agencyBilling.js
 * What an agency sells to its own clients, and how it gets paid.
 *
 *   agency_offers         the agency's price list: plans (what a client workspace
 *                         may use) and services (anything else the agency sells)
 *   agency_subscriptions  which client has which offer, with the price agreed
 *   agency_invoices       one row per billed period, so no period is billed twice
 *
 * Money never touches the platform's own payment account: invoices are created
 * in the agency's home workspace (Invoices & Payments) and paid through the
 * processor the agency connected there.
 *
 * An agency can only pass on what its own plan includes: features are refused
 * and limits are capped at the home workspace's own.
 */

const { pool } = require('./db');
const logger = require('../utils/logger');
const agencies = require('./agencies');
const money = require('../payments/money');

const MODULES = ['ai', 'smtp', 'hrms', 'payments', 'stores'];
const MODULE_NAMES = {
  ai: 'AI replies',
  smtp: 'Email (SMTP)',
  hrms: 'HR',
  payments: 'Invoices & Payments',
  stores: 'Online stores',
};
const LIMITS = {
  max_agents_allowed: 'Team members',
  max_brands_allowed: 'Brands',
  conversation_limit: 'Conversations per month',
  max_stores: 'Stores',
};
const KINDS = ['plan', 'service'];
const BILLING = ['month', 'year', 'one_time'];
const DUE_DAYS = 7;
const MAX_PRICE = 100_000_000; // minor units

const bad = (message, status = 400) =>
  Object.assign(new Error(message), { status });

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await agencies.ensureAgencySchema();
      await require('../payments/schema').ensureSchema();
      await pool.query(`
        ALTER TABLE agencies ADD COLUMN IF NOT EXISTS overdue_lock_days INTEGER;
        CREATE TABLE IF NOT EXISTS agency_offers (
          id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          agency_id    UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
          kind         TEXT NOT NULL CHECK (kind IN ('plan','service')),
          name         TEXT NOT NULL,
          description  TEXT NOT NULL DEFAULT '',
          price        BIGINT NOT NULL DEFAULT 0,
          currency     TEXT NOT NULL DEFAULT 'usd',
          billing      TEXT NOT NULL DEFAULT 'month' CHECK (billing IN ('month','year','one_time')),
          trial_days   INTEGER NOT NULL DEFAULT 0,
          features     JSONB NOT NULL DEFAULT '{}',
          limits       JSONB NOT NULL DEFAULT '{}',
          visible      BOOLEAN NOT NULL DEFAULT TRUE,
          active       BOOLEAN NOT NULL DEFAULT TRUE,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_agency_offers ON agency_offers (agency_id, kind, active);
        CREATE TABLE IF NOT EXISTS agency_subscriptions (
          id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          agency_id       UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
          tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
          offer_id        UUID NOT NULL REFERENCES agency_offers(id),
          kind            TEXT NOT NULL,
          price           BIGINT NOT NULL,
          currency        TEXT NOT NULL,
          billing         TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'active',
          anchor_on       DATE NOT NULL DEFAULT CURRENT_DATE,
          next_invoice_on DATE,
          last_error      TEXT,
          created_by      TEXT,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          cancelled_at    TIMESTAMPTZ
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_agency_sub_one_plan
          ON agency_subscriptions (tenant_id) WHERE kind = 'plan' AND status = 'active';
        CREATE INDEX IF NOT EXISTS idx_agency_sub_due
          ON agency_subscriptions (next_invoice_on) WHERE status = 'active' AND next_invoice_on IS NOT NULL;
        CREATE TABLE IF NOT EXISTS agency_invoices (
          subscription_id UUID NOT NULL REFERENCES agency_subscriptions(id) ON DELETE CASCADE,
          period_start    DATE NOT NULL,
          tenant_id       UUID NOT NULL,
          invoice_id      UUID,
          claimed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (subscription_id, period_start)
        );
        CREATE INDEX IF NOT EXISTS idx_agency_invoices_tenant ON agency_invoices (tenant_id);
      `);
    })().catch((err) => {
      schemaReady = null;
      logger.error({ err: err.message }, 'agency_billing_schema_failed');
      throw err;
    });
  }
  return schemaReady;
}

// ── What the agency itself may use ───────────────────────────────────────────
function shapeEntitlements(row) {
  return {
    features: Object.fromEntries(
      MODULES.map((m) => [m, Boolean(row?.[`${m}_feature_enabled`])]),
    ),
    limits: Object.fromEntries(
      Object.keys(LIMITS).map((k) => [k, row?.[k] ?? null]),
    ),
  };
}

async function homeEntitlements(homeTenantId, db = pool) {
  const { rows } = await db.query(
    `SELECT ${MODULES.map((m) => `${m}_feature_enabled`).join(', ')}, ${Object.keys(LIMITS).join(', ')}
       FROM tenants WHERE id = $1`,
    [homeTenantId],
  );
  return shapeEntitlements(rows[0]);
}

/** Lowest of two limits; null means no limit. */
const lower = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));

/** Caps an offer at the agency's own plan. */
function clamp(want, home) {
  return {
    features: Object.fromEntries(
      MODULES.map((m) => [
        m,
        Boolean(want.features?.[m]) && Boolean(home.features[m]),
      ]),
    ),
    limits: Object.fromEntries(
      Object.keys(LIMITS).map((k) => [
        k,
        lower(want.limits?.[k] ?? null, home.limits[k]),
      ]),
    ),
  };
}

async function applyEntitlements(db, tenantId, ent) {
  await db.query(
    `UPDATE tenants SET
       ${MODULES.map((m, i) => `${m}_feature_enabled = $${i + 2}`).join(', ')},
       max_agents_allowed = $7, max_brands_allowed = $8, conversation_limit = $9,
       max_stores = COALESCE($10, max_stores), plan = 'agency', updated_at = NOW()
     WHERE id = $1`,
    [
      tenantId,
      ...MODULES.map((m) => ent.features[m]),
      ent.limits.max_agents_allowed,
      ent.limits.max_brands_allowed,
      ent.limits.conversation_limit,
      ent.limits.max_stores,
    ],
  );
}

// ── Offers ───────────────────────────────────────────────────────────────────
function parseLimit(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0)
    throw bad(`${label} must be a whole number, or empty for no limit`);
  return n;
}

/** Validates an offer. `price` arrives in major units (49.5 = 49.50). */
function cleanOffer(input = {}, home) {
  const kind = input.kind;
  if (!KINDS.includes(kind)) throw bad('kind must be plan or service');
  const name = String(input.name || '')
    .trim()
    .slice(0, 120);
  if (!name) throw bad('Name is required');
  const billing = input.billing || 'month';
  if (!BILLING.includes(billing))
    throw bad('billing must be month, year or one_time');
  if (kind === 'plan' && billing === 'one_time')
    throw bad('A plan is billed every month or every year');
  const currency = String(input.currency || 'usd').toLowerCase();
  if (!/^[a-z]{3}$/.test(currency))
    throw bad('currency must be a three-letter code like USD');
  const rawPrice = Number(input.price ?? 0);
  if (!Number.isFinite(rawPrice) || rawPrice < 0)
    throw bad('Price must be 0 or more');
  const price = money.toMinor(rawPrice, currency);
  if (price > MAX_PRICE) throw bad('That price is too high');
  const trialDays = parseLimit(input.trial_days, 'Trial days') ?? 0;
  if (trialDays > 365) throw bad('Trial days can be at most 365');

  let features = {};
  let limits = {};
  if (kind === 'plan') {
    const missing = MODULES.filter(
      (m) => input.features?.[m] && !home.features[m],
    );
    if (missing.length)
      throw bad(
        `Your own plan does not include ${missing.map((m) => MODULE_NAMES[m]).join(', ')}, so you cannot sell it.`,
      );
    const wanted = Object.fromEntries(
      Object.entries(LIMITS).map(([k, label]) => [
        k,
        parseLimit(input.limits?.[k], label),
      ]),
    );
    ({ features, limits } = clamp(
      { features: input.features, limits: wanted },
      home,
    ));
  }
  return {
    kind,
    name,
    description: String(input.description || '')
      .trim()
      .slice(0, 1000),
    price,
    currency,
    billing,
    trial_days: trialDays,
    features,
    limits,
    visible: input.visible !== false,
  };
}

const shapeOffer = (o) =>
  o && {
    ...o,
    price: Number(o.price),
    price_major: money.toMajorString(o.price, o.currency),
  };

async function listOffers(agencyId, { visibleOnly = false } = {}) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT o.*, (SELECT COUNT(*)::int FROM agency_subscriptions s
                   WHERE s.offer_id = o.id AND s.status = 'active') AS clients
       FROM agency_offers o
      WHERE o.agency_id = $1 AND o.active AND ($2 = FALSE OR o.visible)
      ORDER BY o.kind, o.price, o.created_at`,
    [agencyId, visibleOnly],
  );
  return rows.map(shapeOffer);
}

async function getOffer(agencyId, id) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT * FROM agency_offers WHERE id = $1 AND agency_id = $2 AND active`,
    [id, agencyId],
  );
  if (!rows[0]) throw bad('Plan or service not found', 404);
  return rows[0];
}

async function createOffer(agency, input) {
  await ensureSchema();
  const o = cleanOffer(input, await homeEntitlements(agency.home_tenant_id));
  const { rows } = await pool.query(
    `INSERT INTO agency_offers
       (agency_id, kind, name, description, price, currency, billing, trial_days, features, limits, visible)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [
      agency.id,
      o.kind,
      o.name,
      o.description,
      o.price,
      o.currency,
      o.billing,
      o.trial_days,
      JSON.stringify(o.features),
      JSON.stringify(o.limits),
      o.visible,
    ],
  );
  return shapeOffer(rows[0]);
}

/**
 * Updates an offer. Clients already on a plan get its new features and limits
 * at once, but keep the price they agreed to.
 */
async function updateOffer(agency, id, input) {
  const cur = await getOffer(agency.id, id);
  const home = await homeEntitlements(agency.home_tenant_id);
  const o = cleanOffer(
    {
      ...cur,
      price: money.toMajorString(cur.price, cur.currency),
      ...input,
      kind: cur.kind,
    },
    home,
  );
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE agency_offers SET name=$3, description=$4, price=$5, currency=$6, billing=$7,
         trial_days=$8, features=$9, limits=$10, visible=$11, updated_at=NOW()
       WHERE id=$1 AND agency_id=$2 RETURNING *`,
      [
        id,
        agency.id,
        o.name,
        o.description,
        o.price,
        o.currency,
        o.billing,
        o.trial_days,
        JSON.stringify(o.features),
        JSON.stringify(o.limits),
        o.visible,
      ],
    );
    if (cur.kind === 'plan') {
      const { rows: subs } = await client.query(
        `SELECT tenant_id FROM agency_subscriptions WHERE offer_id = $1 AND status = 'active'`,
        [id],
      );
      for (const s of subs) await applyEntitlements(client, s.tenant_id, o);
    }
    await client.query('COMMIT');
    return shapeOffer(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Takes an offer off sale. Clients who have it keep it. */
async function archiveOffer(agencyId, id) {
  await getOffer(agencyId, id);
  await pool.query(
    `UPDATE agency_offers SET active = FALSE, updated_at = NOW() WHERE id = $1`,
    [id],
  );
}

// ── Subscriptions ────────────────────────────────────────────────────────────
/** Everything the agency's own plan includes: used when no plan is chosen. */
async function applyDefaultEntitlements(db, agency, tenantId) {
  await applyEntitlements(
    db,
    tenantId,
    await homeEntitlements(agency.home_tenant_id, db),
  );
}

/**
 * Gives a client an offer. Runs inside the caller's transaction when `db` is a
 * client. Changing plan keeps the current billing date, so nobody is billed
 * twice for the same period; the new price starts with the next invoice.
 */
async function subscribe(db, { agency, tenantId, offer, by }) {
  await db.query('SELECT 1 FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]);
  let previous = null;
  if (offer.kind === 'plan') {
    const { rows } = await db.query(
      `UPDATE agency_subscriptions SET status = 'cancelled', cancelled_at = NOW()
        WHERE tenant_id = $1 AND kind = 'plan' AND status = 'active'
        RETURNING offer_id, next_invoice_on::text AS next_invoice_on`,
      [tenantId],
    );
    previous = rows[0] || null;
    const home = await homeEntitlements(agency.home_tenant_id, db);
    await applyEntitlements(db, tenantId, clamp(offer, home));
  }
  const { rows } = await db.query(
    `INSERT INTO agency_subscriptions
       (agency_id, tenant_id, offer_id, kind, price, currency, billing, anchor_on, next_invoice_on, created_by)
     SELECT $1,$2,$3,$4,$5,$6,$7, d.start_on, CASE WHEN $5::bigint > 0 THEN d.start_on END, $10
       FROM (SELECT COALESCE($8::date, CURRENT_DATE + $9::int) AS start_on) d
     RETURNING *`,
    [
      agency.id,
      tenantId,
      offer.id,
      offer.kind,
      offer.price,
      offer.currency,
      offer.billing,
      previous?.next_invoice_on || null,
      offer.trial_days || 0,
      by || null,
    ],
  );
  return rows[0];
}

async function assignOffer({ agency, tenantId, offerId, by }) {
  const offer = await getOffer(agency.id, offerId);
  const client = await pool.connect();
  let sub;
  try {
    await client.query('BEGIN');
    if (offer.kind === 'plan') {
      const { rows } = await client.query(
        `SELECT 1 FROM agency_subscriptions
          WHERE tenant_id = $1 AND offer_id = $2 AND status = 'active'`,
        [tenantId, offer.id],
      );
      if (rows[0]) throw bad('This client is already on that plan', 409);
    }
    sub = await subscribe(client, { agency, tenantId, offer, by });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await billDue({ subscriptionId: sub.id });
  return sub;
}

async function cancelService(agencyId, subscriptionId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `UPDATE agency_subscriptions
        SET status = 'cancelled', cancelled_at = NOW(), next_invoice_on = NULL
      WHERE id = $1 AND agency_id = $2 AND kind = 'service' AND status = 'active'
      RETURNING id`,
    [subscriptionId, agencyId],
  );
  if (!rows[0]) throw bad('Service not found', 404);
}

async function listSubscriptions(agencyId, tenantId = null) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT s.id, s.tenant_id, s.offer_id, s.kind, s.price::float8 AS price, s.currency, s.billing,
            s.next_invoice_on::text AS next_invoice_on, s.last_error, s.created_at,
            o.name, t.company_name
       FROM agency_subscriptions s
       JOIN agency_offers o ON o.id = s.offer_id
       JOIN tenants t ON t.id = s.tenant_id
      WHERE s.agency_id = $1 AND s.status = 'active' AND ($2::uuid IS NULL OR s.tenant_id = $2)
      ORDER BY t.company_name, s.kind, s.created_at`,
    [agencyId, tenantId],
  );
  return rows;
}

// ── Invoicing ────────────────────────────────────────────────────────────────
/** Address the agency's clients should see: its own domain when it has one. */
async function clientBaseUrl(agencyId) {
  const host = await agencies.primaryDomain(agencyId);
  return host
    ? `https://${host}`
    : String(process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
}

async function invoicePeriod(sub) {
  const pay = require('../payments/service');
  // The period row is the lock: a second run, or a second API process, finds it
  // taken. A run that died half-way (no invoice after 10 minutes) is retried.
  const { rows: claim } = await pool.query(
    `INSERT INTO agency_invoices (subscription_id, period_start, tenant_id) VALUES ($1, $2, $3)
     ON CONFLICT (subscription_id, period_start) DO UPDATE SET claimed_at = NOW()
       WHERE agency_invoices.invoice_id IS NULL AND agency_invoices.claimed_at < NOW() - INTERVAL '10 minutes'
     RETURNING period_start`,
    [sub.id, sub.period, sub.tenant_id],
  );
  if (claim[0]) {
    try {
      const doc = await pay.createDocument(
        sub.home_tenant_id,
        {
          customer_name: sub.company_name,
          customer_email: sub.admin_email || '',
          title: sub.offer_name,
          currency: sub.currency,
          line_items: [
            {
              description: sub.offer_name,
              quantity: 1,
              unit_price: Number(sub.price),
            },
          ],
          due_date: sub.due_on,
        },
        { by: 'Client billing' },
      );
      await pool.query(
        `UPDATE agency_invoices SET invoice_id = $3 WHERE subscription_id = $1 AND period_start = $2`,
        [sub.id, sub.period, doc.id],
      );
      // Without a mail server the client still finds the invoice under Billing.
      await pay.markSent(sub.home_tenant_id, doc.id);
      await pay
        .sendDocument(sub.home_tenant_id, doc.id)
        .catch((err) =>
          logger.warn(
            { err: err.message, subscriptionId: sub.id },
            'agency_invoice_email_not_sent',
          ),
        );
    } catch (err) {
      await pool.query(
        `DELETE FROM agency_invoices WHERE subscription_id = $1 AND period_start = $2 AND invoice_id IS NULL`,
        [sub.id, sub.period],
      );
      throw err;
    }
  } else {
    const { rows } = await pool.query(
      `SELECT invoice_id FROM agency_invoices WHERE subscription_id = $1 AND period_start = $2`,
      [sub.id, sub.period],
    );
    if (!rows[0]?.invoice_id) return; // another process is on it
  }
  // Dates count from the anchor, so a plan started on the 31st stays at month
  // end. Periods missed while the client was suspended are not billed later.
  await pool.query(
    `UPDATE agency_subscriptions s SET last_error = NULL, next_invoice_on = CASE
       WHEN billing = 'one_time' THEN NULL
       ELSE (SELECT MIN(d)::date FROM (
               SELECT s.anchor_on + n * (CASE WHEN s.billing = 'year' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END) AS d
                 FROM generate_series(1, 1200) n) x
              WHERE d > GREATEST(CURRENT_DATE, $2::date)) END
     WHERE id = $1`,
    [sub.id, sub.period],
  );
}

/** Creates the invoices that are due today or earlier. */
async function billDue({ subscriptionId = null } = {}) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT s.*, s.next_invoice_on::text AS period, (CURRENT_DATE + ${DUE_DAYS})::text AS due_on,
            o.name AS offer_name, a.home_tenant_id, t.company_name,
            h.payments_feature_enabled AS can_bill,
            (SELECT email FROM agents g WHERE g.tenant_id = t.id AND g.role = 'admin' AND g.is_active
              ORDER BY g.created_at LIMIT 1) AS admin_email
       FROM agency_subscriptions s
       JOIN agencies a ON a.id = s.agency_id AND a.status = 'active'
       JOIN agency_offers o ON o.id = s.offer_id
       JOIN tenants t ON t.id = s.tenant_id AND t.account_status = 'active' AND t.agency_id = a.id
       JOIN tenants h ON h.id = a.home_tenant_id
      WHERE s.status = 'active' AND s.next_invoice_on <= CURRENT_DATE
        AND ($1::uuid IS NULL OR s.id = $1)
      ORDER BY s.next_invoice_on LIMIT 200`,
    [subscriptionId],
  );
  for (const sub of rows) {
    try {
      if (!sub.can_bill)
        throw new Error(
          'Your plan does not include Invoices & Payments, so this client was not billed.',
        );
      await invoicePeriod(sub);
    } catch (err) {
      logger.error(
        { err: err.message, subscriptionId: sub.id },
        'agency_client_invoice_failed',
      );
      await pool.query(
        `UPDATE agency_subscriptions SET last_error = $2 WHERE id = $1`,
        [sub.id, String(err.message).slice(0, 300)],
      );
    }
  }
}

/** After an agency downgrades, its clients lose what it no longer has. */
async function capClients() {
  await ensureSchema();
  const flags = MODULES.map((m) => `${m}_feature_enabled`);
  const nums = Object.keys(LIMITS);
  const next = [
    ...flags.map((f) => `(c.${f} AND h.${f})`),
    // LEAST ignores NULL, which stands for "no limit".
    ...nums.map((k) => `LEAST(c.${k}, h.${k})`),
  ];
  const cols = [...flags, ...nums];
  await pool.query(
    `UPDATE tenants c SET ${cols.map((k, i) => `${k} = ${next[i]}`).join(', ')}, updated_at = NOW()
       FROM agencies a JOIN tenants h ON h.id = a.home_tenant_id
      WHERE c.agency_id = a.id AND a.status = 'active' AND c.id <> h.id
        AND (${cols.map((k) => `c.${k}`).join(', ')}) IS DISTINCT FROM (${next.join(', ')})`,
  );
}

// ── The client's side ────────────────────────────────────────────────────────
async function clientInvoices(tenantId, agencyId) {
  await ensureSchema();
  const base = await clientBaseUrl(agencyId);
  const { rows } = await pool.query(
    `SELECT i.*, i.due_date::text AS due_on, ai.subscription_id
       FROM agency_invoices ai JOIN pay_invoices i ON i.id = ai.invoice_id
      WHERE ai.tenant_id = $1 AND i.status <> 'draft'
      ORDER BY i.created_at DESC LIMIT 50`,
    [tenantId],
  );
  return rows.map((i) => ({
    id: i.id,
    subscription_id: i.subscription_id,
    number: i.number,
    title: i.title,
    status: money.deriveStatus(i),
    total: Number(i.total),
    balance: Math.max(0, Number(i.total) - Number(i.amount_paid)),
    currency: i.currency,
    due_on: i.due_on,
    pay_url: `${base}/pay/${i.public_token}`,
  }));
}

/** A client orders one of its agency's services and gets a link to pay. */
async function orderService({ agency, tenantId, offerId, by }) {
  if (agency.status !== 'active')
    throw bad('Ordering is not available right now', 403);
  const offer = await getOffer(agency.id, offerId);
  if (offer.kind !== 'service' || !offer.visible)
    throw bad('Service not found', 404);
  const home = await homeEntitlements(agency.home_tenant_id);
  if (!home.features.payments)
    throw bad('Ordering is not available right now', 403);
  const open = (await listSubscriptions(agency.id, tenantId)).find(
    (s) => s.offer_id === offer.id,
  );
  const unpaid = async (subId) =>
    (await clientInvoices(tenantId, agency.id)).find(
      (i) =>
        i.subscription_id === subId && i.status !== 'void' && i.balance > 0,
    );
  if (open) {
    const invoice = await unpaid(open.id);
    if (invoice) return { pay_url: invoice.pay_url };
    if (offer.billing !== 'one_time')
      throw bad('You already have this service', 409);
  }
  const sub = await assignOffer({ agency, tenantId, offerId, by });
  return { pay_url: (await unpaid(sub.id))?.pay_url || null };
}

/**
 * Whether a client workspace is locked, and why:
 *   suspended      its agency switched it off
 *   agency_inactive the agency's own account is suspended or unpaid
 *   overdue        a plan invoice is unpaid longer than the agency allows
 */
async function clientLock(tenantId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT t.account_status, a.status AS agency_status,
            (h.subscription_status IN ('cancelled','paused')
              OR (h.subscription_status = 'past_due' AND h.grace_period_ends_at < NOW())
              OR (h.subscription_status = 'trialing' AND h.trial_ends_at < NOW() - INTERVAL '7 days')) AS home_locked,
            (a.overdue_lock_days IS NOT NULL AND EXISTS (
               SELECT 1 FROM agency_invoices ai
                 JOIN agency_subscriptions s ON s.id = ai.subscription_id AND s.kind = 'plan'
                 JOIN pay_invoices i ON i.id = ai.invoice_id
                WHERE ai.tenant_id = t.id AND i.status NOT IN ('void','draft') AND i.amount_paid < i.total
                  AND i.due_date + a.overdue_lock_days < CURRENT_DATE)) AS overdue
       FROM tenants t JOIN agencies a ON a.id = t.agency_id JOIN tenants h ON h.id = a.home_tenant_id
      WHERE t.id = $1`,
    [tenantId],
  );
  const r = rows[0];
  if (!r) return null;
  if (r.account_status !== 'active') return 'suspended';
  if (r.agency_status !== 'active' || r.home_locked) return 'agency_inactive';
  return r.overdue ? 'overdue' : null;
}

/** The agency this workspace is a client of, or null (also for its own home). */
async function agencyOfClient(tenantId) {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT a.* FROM tenants t JOIN agencies a ON a.id = t.agency_id
      WHERE t.id = $1 AND a.home_tenant_id IS DISTINCT FROM t.id`,
    [tenantId],
  );
  return rows[0] || null;
}

// ── Worker ───────────────────────────────────────────────────────────────────
const TICK_MS = 10 * 60 * 1000;
let timer = null;
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    await capClients();
    await billDue();
  } catch (err) {
    logger.error({ err: err.message }, 'agency_billing_worker_error');
  } finally {
    running = false;
  }
}

function startAgencyBillingWorker() {
  if (timer || process.env.AGENCY_BILLING_WORKER === 'off') return;
  setTimeout(tick, 30_000).unref?.();
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
}

module.exports = {
  MODULES,
  MODULE_NAMES,
  LIMITS,
  ensureSchema,
  homeEntitlements,
  clamp,
  cleanOffer,
  listOffers,
  getOffer,
  createOffer,
  updateOffer,
  archiveOffer,
  applyDefaultEntitlements,
  subscribe,
  assignOffer,
  cancelService,
  listSubscriptions,
  billDue,
  capClients,
  clientInvoices,
  orderService,
  clientLock,
  agencyOfClient,
  clientBaseUrl,
  startAgencyBillingWorker,
};
