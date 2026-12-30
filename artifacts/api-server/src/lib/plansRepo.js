'use strict';

/**
 * plansRepo.js
 * Source of truth for subscription plans, stored in the `billing_plans`
 * Postgres table and kept in sync with Paddle Billing's catalog.
 *
 * Why a DB table instead of reading the provider's catalog directly:
 *   - The previous design stored plans as Stripe products and read them from a
 *     synced `stripe` schema. That breaks the moment Stripe is unavailable.
 *   - With a local table as the source of truth, plan management (create / edit /
 *     archive, including per-plan features and the Free plan) always works, and
 *     paid plans are mirrored into Paddle so checkout can use their price IDs.
 *
 * Paddle sync rules:
 *   - Free plans (is_free=true / amount 0) never get a Paddle product.
 *   - Creating a paid plan creates a Paddle product + recurring monthly price.
 *   - Changing a paid plan's price creates a new Paddle price and archives the
 *     old one (Paddle prices are immutable).
 *   - All Paddle calls are best-effort: a Paddle outage never blocks DB writes.
 *     A plan with no paddle_price_id is flagged as un-synced in the UI and is
 *     lazily synced the next time checkout needs it.
 */

const { pool } = require('./db');
const logger = require('../utils/logger');
const paddle = require('./paddleClient');
const { normalizeModules } = require('./modules');

const TRIAL_DAYS = 14;

// The plans a new installation starts with. The super admin can change them
// later. The marketing site shows the same numbers from its lib/plans.ts.
// prettier-ignore
const DEFAULT_PLANS = [
  { slug: 'free', name: 'Free', description: 'Get started with the essentials.', cents: 0, order: 0, ai: false, smtp: false, payments: false, brands: 1, agents: 2, conversations: 100, workspaces: 0 },
  { slug: 'starter', name: 'OmniCore Starter', description: 'For small teams that want every customer in one inbox.', cents: 4900, order: 1, ai: false, smtp: false, payments: false, brands: 1, agents: 3, conversations: 500, workspaces: 0 },
  { slug: 'growth', name: 'OmniCore Growth', description: 'For growing teams that want AI to answer first.', cents: 9900, order: 2, ai: true, smtp: true, payments: false, brands: 10, agents: 999, conversations: 2000, workspaces: 0 },
  { slug: 'agency', name: 'OmniCore Agency', description: 'For agencies that sell OmniCore under their own brand.', cents: 29700, order: 3, ai: true, smtp: true, payments: true, brands: 10, agents: 999, conversations: 2000, workspaces: 10 },
];

// Plans that open one product (see lib/modules.js), sold next to the
// all-in-one plans. The marketing site shows them from PRODUCT_PLANS.
// prettier-ignore
const PRODUCT_PLANS = [
  { slug: 'inbox', name: 'OmniCore Inbox', description: 'Website chat, email, SMS, WhatsApp and social messages in one inbox.', cents: 2900, order: 10, modules: ['inbox'], ai: false, smtp: false, payments: false, brands: 1, agents: 3, conversations: 500, workspaces: 0 },
  { slug: 'inbox_ai', name: 'OmniCore Inbox with AI', description: 'The inbox, with AI that answers from your help articles.', cents: 5900, order: 11, modules: ['inbox'], ai: true, smtp: true, payments: false, brands: 1, agents: 5, conversations: 1000, workspaces: 0 },
  { slug: 'crm', name: 'OmniCore CRM & Marketing', description: 'Pipelines, workflows, campaigns, sites and booking pages.', cents: 3900, order: 12, modules: ['crm'], ai: false, smtp: true, payments: false, brands: 1, agents: 3, conversations: 500, workspaces: 0 },
  { slug: 'pos', name: 'OmniCore Point of Sale', description: 'Till, stock, suppliers and sales reports.', cents: 2900, order: 13, modules: ['pos'], ai: false, smtp: false, payments: false, brands: 1, agents: 5, conversations: 500, workspaces: 0 },
  { slug: 'communities', name: 'OmniCore Communities & Courses', description: 'Member groups, courses and lessons.', cents: 2900, order: 14, modules: ['communities'], ai: false, smtp: false, payments: false, brands: 1, agents: 3, conversations: 500, workspaces: 0 },
  { slug: 'payments', name: 'OmniCore Invoices & Payments', description: 'Send invoices and get paid through your own payment account.', cents: 1900, order: 15, modules: ['payments'], ai: false, smtp: false, payments: true, brands: 1, agents: 3, conversations: 500, workspaces: 0 },
];

function insertDefaultPlan(p) {
  return pool.query(
    `INSERT INTO billing_plans
       (slug, name, description, amount_cents, is_free, self_serve, sort_order,
        ai_feature_enabled, smtp_feature_enabled, payments_feature_enabled,
        max_brands_allowed, max_agents_allowed, conversation_limit, max_workspaces, modules)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (slug) DO NOTHING`,
    [
      p.slug,
      p.name,
      p.description,
      p.cents,
      p.cents === 0,
      p.cents > 0,
      p.order,
      p.ai,
      p.smtp,
      p.payments,
      p.brands,
      p.agents,
      p.conversations,
      p.workspaces,
      p.modules || null,
    ],
  );
}

// ─── Schema + seed (idempotent) ──────────────────────────────────────────────
let _ready = null;
function ensureSchema() {
  if (_ready) return _ready;
  _ready = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS billing_plans (
        id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        slug                 TEXT NOT NULL UNIQUE,
        name                 TEXT NOT NULL,
        description          TEXT,
        amount_cents         INTEGER NOT NULL DEFAULT 0,
        currency             TEXT NOT NULL DEFAULT 'usd',
        interval             TEXT NOT NULL DEFAULT 'month',
        is_free              BOOLEAN NOT NULL DEFAULT false,
        self_serve           BOOLEAN NOT NULL DEFAULT true,
        active               BOOLEAN NOT NULL DEFAULT true,
        sort_order           INTEGER NOT NULL DEFAULT 0,
        trial_days           INTEGER NOT NULL DEFAULT 14,
        ai_feature_enabled   BOOLEAN NOT NULL DEFAULT false,
        smtp_feature_enabled BOOLEAN NOT NULL DEFAULT false,
        max_brands_allowed   INTEGER,
        max_agents_allowed   INTEGER,
        conversation_limit   INTEGER,
        paddle_product_id    TEXT,
        paddle_price_id      TEXT,
        created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Optional modules sold per plan (added after the first release).
    await pool.query(
      `ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS hrms_feature_enabled BOOLEAN NOT NULL DEFAULT false;
       ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS payments_feature_enabled BOOLEAN NOT NULL DEFAULT false;
       ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS stores_feature_enabled BOOLEAN NOT NULL DEFAULT false;
       ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS max_stores INTEGER NOT NULL DEFAULT 1`,
    );

    // Client workspaces an agency on this plan may have; 0 = not an agency plan.
    // The column's first appearance also marks the one-time move to the plans of
    // January 2027, so later edits by the super admin are never overwritten.
    const { rows: col } = await pool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'billing_plans' AND column_name = 'max_workspaces'`,
    );
    const { rows: modulesCol } = await pool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'billing_plans' AND column_name = 'modules'`,
    );
    await pool.query(
      `ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS max_workspaces INTEGER NOT NULL DEFAULT 0;
       ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS modules TEXT[]`,
    );
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM billing_plans',
    );
    if ((rows[0]?.n || 0) === 0) {
      for (const p of DEFAULT_PLANS) await insertDefaultPlan(p);
      logger.info('billing_plans_seeded');
    } else if (!col[0]) {
      await insertDefaultPlan(DEFAULT_PLANS.find((p) => p.slug === 'agency'));
      // Only where the plan still has its original price. Clearing the Paddle
      // price makes the next checkout create one with the new amount.
      for (const [slug, oldCents] of [
        ['starter', 2900],
        ['growth', 7900],
      ]) {
        const p = DEFAULT_PLANS.find((d) => d.slug === slug);
        await pool.query(
          `UPDATE billing_plans
              SET amount_cents = $3, description = $4, conversation_limit = $5,
                  paddle_price_id = NULL, updated_at = NOW()
            WHERE slug = $1 AND amount_cents = $2`,
          [slug, oldCents, p.cents, p.description, p.conversations],
        );
      }
      logger.info('billing_plans_moved_to_2027');
    }
    // Added once, so a plan the super admin deletes does not come back.
    if (!modulesCol[0]) {
      for (const p of PRODUCT_PLANS) await insertDefaultPlan(p);
    }
  })().catch((err) => {
    _ready = null; // allow retry on next call
    logger.error({ err: err.message }, 'billing_plans_schema_failed');
    throw err;
  });
  return _ready;
}

// ─── Shaping ─────────────────────────────────────────────────────────────────
function shape(r) {
  return {
    id: r.id,
    slug: r.slug,
    plan: r.slug, // alias kept for dashboard/back-compat
    name: r.name,
    description: r.description || '',
    amount: r.amount_cents,
    currency: r.currency,
    interval: r.interval,
    is_free: r.is_free,
    self_serve: r.self_serve,
    active: r.active,
    sort_order: r.sort_order,
    trial_days: r.trial_days,
    paddle_product_id: r.paddle_product_id,
    paddle_price_id: r.paddle_price_id,
    paddle_synced: !!r.paddle_price_id,
    // Products this plan opens; null = all of them.
    modules: r.modules || null,
    features: {
      ai_feature_enabled: r.ai_feature_enabled,
      smtp_feature_enabled: r.smtp_feature_enabled,
      hrms_feature_enabled: Boolean(r.hrms_feature_enabled),
      payments_feature_enabled: Boolean(r.payments_feature_enabled),
      stores_feature_enabled: Boolean(r.stores_feature_enabled),
    },
    limits: {
      max_brands_allowed: r.max_brands_allowed,
      max_agents_allowed: r.max_agents_allowed,
      conversation_limit: r.conversation_limit,
      max_stores: r.max_stores ?? 1,
      max_workspaces: r.max_workspaces ?? 0,
    },
  };
}

// ─── Reads ───────────────────────────────────────────────────────────────────
async function listPlans({ includeInactive = false } = {}) {
  await ensureSchema();
  const where = includeInactive ? '' : 'WHERE active = true';
  const { rows } = await pool.query(
    `SELECT * FROM billing_plans ${where} ORDER BY sort_order ASC, amount_cents ASC`,
  );
  return rows.map(shape);
}

/** Self-serve, purchasable plans for the tenant billing grid (excludes free). */
async function listSelfServePlans() {
  await ensureSchema();
  const { rows } = await pool.query(
    `SELECT * FROM billing_plans
     WHERE active = true AND self_serve = true AND is_free = false
     ORDER BY sort_order ASC, amount_cents ASC`,
  );
  return rows.map(shape);
}

async function getPlanRowBySlug(slug) {
  await ensureSchema();
  const { rows } = await pool.query(
    'SELECT * FROM billing_plans WHERE slug = $1 LIMIT 1',
    [String(slug).toLowerCase()],
  );
  return rows[0] || null;
}

async function getPlanBySlug(slug) {
  const row = await getPlanRowBySlug(slug);
  return row ? shape(row) : null;
}

// ─── Paddle sync ─────────────────────────────────────────────────────────────
/**
 * Ensures a paid plan has a live Paddle product + price matching its current
 * amount. Persists the resulting ids. Returns { plan, warning }.
 * Best-effort: on Paddle failure the DB row is returned unchanged with a warning.
 */
async function syncPlanToPaddle(row) {
  if (row.is_free || row.amount_cents <= 0) return { row, warning: null };

  try {
    const customData = { plan: row.slug, self_serve: String(row.self_serve) };

    let productId = row.paddle_product_id;
    if (!productId) {
      const product = await paddle.createPaddleProduct({
        name: row.name,
        description: row.description,
        customData,
      });
      productId = product.id;
    } else {
      await paddle
        .updatePaddleProduct(productId, {
          name: row.name,
          description: row.description,
          customData,
        })
        .catch((err) =>
          logger.warn(
            { err: err.message, productId },
            'paddle_product_update_failed',
          ),
        );
    }

    const price = await paddle.createPaddlePrice({
      productId,
      amountCents: row.amount_cents,
      currency: row.currency,
      trialDays: row.trial_days,
      plan: row.slug,
    });

    // Archive the previous price (immutable; replaced by the new one).
    if (row.paddle_price_id && row.paddle_price_id !== price.id) {
      await paddle
        .archivePaddlePrice(row.paddle_price_id)
        .catch((err) =>
          logger.warn({ err: err.message }, 'paddle_price_archive_failed'),
        );
    }

    const { rows } = await pool.query(
      `UPDATE billing_plans
         SET paddle_product_id = $1, paddle_price_id = $2, updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [productId, price.id, row.id],
    );
    logger.info(
      { slug: row.slug, productId, priceId: price.id },
      'plan_synced_to_paddle',
    );
    return { row: rows[0], warning: null };
  } catch (err) {
    logger.error(
      { err: err.message, slug: row.slug },
      'plan_paddle_sync_failed',
    );
    return { row, warning: `Saved, but Paddle sync failed: ${err.message}` };
  }
}

/**
 * Returns a usable Paddle price id for a plan slug, lazily creating the Paddle
 * objects if the plan exists but has not been synced yet. Falls back to the
 * PADDLE_<SLUG>_PRICE_ID env var. Returns null if nothing is available.
 */
async function ensurePaddlePriceId(slug) {
  const row = await getPlanRowBySlug(slug);
  if (!row || row.is_free || row.amount_cents <= 0) {
    return paddle.getPaddlePriceId(slug);
  }
  if (row.paddle_price_id) return row.paddle_price_id;
  const { row: synced } = await syncPlanToPaddle(row);
  // No env fallback here: that price may not match the amount on the plan.
  return synced.paddle_price_id || null;
}

// ─── Writes ──────────────────────────────────────────────────────────────────
function slugify(input) {
  return String(input)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normInt(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function createPlan(body) {
  await ensureSchema();
  const name = String(body.name || '').trim();
  if (!name) {
    const e = new Error('name is required');
    e.status = 400;
    throw e;
  }

  const slug = slugify(body.slug || body.plan || name);
  if (!slug) {
    const e = new Error('A valid plan key/slug is required');
    e.status = 400;
    throw e;
  }

  const isFree = !!body.is_free;
  const amount = isFree ? 0 : (normInt(body.amount) ?? 0);

  const existing = await getPlanRowBySlug(slug);
  if (existing) {
    const e = new Error(`A plan with key "${slug}" already exists`);
    e.status = 409;
    throw e;
  }

  const { rows } = await pool.query(
    `INSERT INTO billing_plans
       (slug, name, description, amount_cents, currency, is_free, self_serve, sort_order,
        trial_days, ai_feature_enabled, smtp_feature_enabled,
        max_brands_allowed, max_agents_allowed, conversation_limit, hrms_feature_enabled,
        payments_feature_enabled, stores_feature_enabled, max_stores, max_workspaces, modules)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     RETURNING *`,
    [
      slug,
      name,
      String(body.description || '').trim() || null,
      amount,
      String(body.currency || 'usd').toLowerCase(),
      isFree,
      isFree ? false : body.self_serve !== false,
      normInt(body.sort_order) ?? 0,
      normInt(body.trial_days) ?? TRIAL_DAYS,
      !!body.ai_feature_enabled,
      !!body.smtp_feature_enabled,
      normInt(body.max_brands_allowed),
      normInt(body.max_agents_allowed),
      normInt(body.conversation_limit),
      !!body.hrms_feature_enabled,
      !!body.payments_feature_enabled,
      !!body.stores_feature_enabled,
      Math.max(0, normInt(body.max_stores) ?? 1),
      normInt(body.max_workspaces) ?? 0,
      normalizeModules(body.modules),
    ],
  );

  const { row, warning } = await syncPlanToPaddle(rows[0]);
  logger.info({ slug }, 'plan_created');
  return { plan: shape(row), warning };
}

async function updatePlan(id, body) {
  await ensureSchema();
  const { rows: cur } = await pool.query(
    'SELECT * FROM billing_plans WHERE id = $1',
    [id],
  );
  const existing = cur[0];
  if (!existing) {
    const e = new Error('Plan not found');
    e.status = 404;
    throw e;
  }

  const next = { ...existing };
  if (body.name !== undefined)
    next.name = String(body.name).trim() || existing.name;
  if (body.description !== undefined)
    next.description = String(body.description).trim() || null;
  if (body.currency !== undefined)
    next.currency = String(body.currency).toLowerCase();
  if (body.active !== undefined) next.active = !!body.active;
  if (body.sort_order !== undefined)
    next.sort_order = normInt(body.sort_order) ?? existing.sort_order;
  if (body.trial_days !== undefined)
    next.trial_days = normInt(body.trial_days) ?? existing.trial_days;
  if (body.ai_feature_enabled !== undefined)
    next.ai_feature_enabled = !!body.ai_feature_enabled;
  if (body.smtp_feature_enabled !== undefined)
    next.smtp_feature_enabled = !!body.smtp_feature_enabled;
  if (body.hrms_feature_enabled !== undefined)
    next.hrms_feature_enabled = !!body.hrms_feature_enabled;
  if (body.payments_feature_enabled !== undefined)
    next.payments_feature_enabled = !!body.payments_feature_enabled;
  if (body.stores_feature_enabled !== undefined)
    next.stores_feature_enabled = !!body.stores_feature_enabled;
  if (body.max_stores !== undefined)
    next.max_stores = Math.max(0, normInt(body.max_stores) ?? 1);
  if (body.max_workspaces !== undefined)
    next.max_workspaces = normInt(body.max_workspaces) ?? 0;
  if (body.modules !== undefined) next.modules = normalizeModules(body.modules);
  if (body.max_brands_allowed !== undefined)
    next.max_brands_allowed = normInt(body.max_brands_allowed);
  if (body.max_agents_allowed !== undefined)
    next.max_agents_allowed = normInt(body.max_agents_allowed);
  if (body.conversation_limit !== undefined)
    next.conversation_limit = normInt(body.conversation_limit);
  // Free plans never carry a price or self-serve flag.
  if (!existing.is_free) {
    if (body.self_serve !== undefined) next.self_serve = !!body.self_serve;
    if (body.amount !== undefined)
      next.amount_cents = normInt(body.amount) ?? existing.amount_cents;
  }

  const { rows } = await pool.query(
    `UPDATE billing_plans SET
       name = $1, description = $2, amount_cents = $3, currency = $4, active = $5,
       self_serve = $6, sort_order = $7, trial_days = $8,
       ai_feature_enabled = $9, smtp_feature_enabled = $10,
       max_brands_allowed = $11, max_agents_allowed = $12, conversation_limit = $13,
       hrms_feature_enabled = $15, payments_feature_enabled = $16,
       stores_feature_enabled = $17, max_stores = $18, max_workspaces = $19,
       modules = $20,
       updated_at = NOW()
     WHERE id = $14 RETURNING *`,
    [
      next.name,
      next.description,
      next.amount_cents,
      next.currency,
      next.active,
      next.self_serve,
      next.sort_order,
      next.trial_days,
      next.ai_feature_enabled,
      next.smtp_feature_enabled,
      next.max_brands_allowed,
      next.max_agents_allowed,
      next.conversation_limit,
      id,
      Boolean(next.hrms_feature_enabled),
      Boolean(next.payments_feature_enabled),
      Boolean(next.stores_feature_enabled),
      next.max_stores ?? 1,
      next.max_workspaces ?? 0,
      next.modules || null,
    ],
  );

  let row = rows[0];
  let warning = null;

  // Re-sync Paddle when the price changed, the plan has no price yet, or core
  // catalog fields changed — but only for active paid plans.
  const priceChanged =
    next.amount_cents !== existing.amount_cents ||
    next.currency !== existing.currency;
  if (!row.is_free && row.active) {
    if (
      priceChanged ||
      !row.paddle_price_id ||
      body.name !== undefined ||
      body.description !== undefined
    ) {
      ({ row, warning } = await syncPlanToPaddle(row));
    }
  } else if (!row.is_free && !row.active && row.paddle_product_id) {
    // Archived — remove it from Paddle's catalog (best-effort).
    await paddle
      .archivePaddleProduct(row.paddle_product_id)
      .catch((err) =>
        logger.warn({ err: err.message }, 'paddle_product_archive_failed'),
      );
  }

  logger.info({ id, slug: row.slug }, 'plan_updated');
  return { plan: shape(row), warning };
}

async function archivePlan(id) {
  return updatePlan(id, { active: false });
}

async function deletePlan(id) {
  await ensureSchema();
  const { rows } = await pool.query(
    'SELECT * FROM billing_plans WHERE id = $1',
    [id],
  );
  const row = rows[0];
  if (!row) {
    const e = new Error('Plan not found');
    e.status = 404;
    throw e;
  }
  if (row.is_free) {
    const e = new Error('The Free plan cannot be removed');
    e.status = 400;
    throw e;
  }
  if (row.paddle_product_id) {
    await paddle
      .archivePaddleProduct(row.paddle_product_id)
      .catch((err) =>
        logger.warn({ err: err.message }, 'paddle_product_archive_failed'),
      );
  }
  await pool.query('DELETE FROM billing_plans WHERE id = $1', [id]);
  logger.info({ id, slug: row.slug }, 'plan_deleted');
  return { ok: true };
}

module.exports = {
  DEFAULT_PLANS,
  PRODUCT_PLANS,
  ensureSchema,
  listPlans,
  listSelfServePlans,
  getPlanBySlug,
  ensurePaddlePriceId,
  createPlan,
  updatePlan,
  archivePlan,
  deletePlan,
};
