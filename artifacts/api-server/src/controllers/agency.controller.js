'use strict';

/**
 * agency.controller.js
 * Atelier OmniCore — Agency (reseller / white-label) API.
 *
 * Public
 *   GET  /api/branding                       branding for the request's Host (login page, dashboard shell)
 *   GET  /api/branding/custom.js             the agency's script; only on its own active domain
 *   GET  /api/branding/manifest.webmanifest  installable-app details with the agency's name and icon
 *
 * Client workspaces (mounted at /api/client-billing, needs the billing permission)
 *   GET    /                                  the agency's plan, services, price list and invoices for this client
 *   POST   /order                             { offer_id } — order a service, returns a link to pay
 *
 * Agency members (mounted at /api/agency, requires agency membership)
 *   GET    /                                  agency, branding, domains, counts, my role
 *   PATCH  /                                  { name?, branding? }
 *   GET    /workspaces                        client workspaces
 *   POST   /workspaces                        { company_name, admin_name, admin_email, offer_id? } → invite sent
 *   PATCH  /workspaces/:id                    { account_status?, max_agents_allowed?, max_brands_allowed?, conversation_limit? }
 *   POST   /workspaces/:id/offers             { offer_id } — put the client on a plan or add a service
 *   GET    /offers                            price list, plus what the agency's own plan allows
 *   POST   /offers                            see lib/agencyBilling.js cleanOffer
 *   PATCH  /offers/:id
 *   DELETE /offers/:id                        off sale; clients who have it keep it
 *   GET    /subscriptions                     which client has what
 *   DELETE /subscriptions/:id                 stop a service
 *   PUT    /billing-settings                  { overdue_lock_days: number | null }
 *   GET    /custom-js, PUT /custom-js         { js } — owners only
 *   GET    /domains                           with DNS instructions
 *   POST   /domains                           { hostname }
 *   POST   /domains/:id/verify
 *   POST   /domains/:id/primary
 *   DELETE /domains/:id
 *   GET    /members                           agency staff
 *   POST   /members                           { email } — must be a user of the agency's home workspace
 *   DELETE /members/:agentId
 *   GET    /ai                                own AI provider (key masked)
 *   PUT    /ai                                { provider: gemini|openai|anthropic, model?, apiKey? }
 *   DELETE /ai                                fall back to the platform AI
 *
 * Super admin (mounted at /api/super-admin/agencies)
 *   GET    /                                  all agencies
 *   POST   /                                  { name, owner_email, home_tenant_id? } — makes a workspace an agency
 *   PATCH  /:id                               { status?, max_workspaces?, name? }
 */

const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../lib/db');
const {
  requireAuth,
  requirePermission,
  applyWorkspaceOverride,
  isSuperAdminAgent,
} = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const billing = require('../lib/agencyBilling');
const agencies = require('../lib/agencies');
const { isReservedEmail } = require('../lib/accounts');
const { sealJson, openJson, mask } = require('../lib/secretBox');
const { publicAppUrl } = require('../lib/env');
const { sendAgentInviteEmail } = require('../services/email.service');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const STATUSES = ['active', 'suspended'];
const AI_PROVIDERS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-opus-5-5',
};

// ── Public branding ──────────────────────────────────────────────────────────
const publicRouter = express.Router();
publicRouter.get(
  '/branding',
  wrap(async (req, res) => {
    const host = String(
      req.query.host || req.headers['x-forwarded-host'] || req.hostname || '',
    );
    const b = await agencies.brandingForHost(host);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(b);
  }),
);

// The Host header is used on purpose: unlike X-Forwarded-Host or a query
// parameter, a page cannot choose it.
publicRouter.get(
  '/branding/custom.js',
  wrap(async (req, res) => {
    const js = await agencies.customJsForHost(req.headers.host);
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-cache');
    if (!js) return res.status(404).send('');
    return res.send(js);
  }),
);

publicRouter.get(
  '/branding/manifest.webmanifest',
  wrap(async (req, res) => {
    const b = await agencies.brandingForHost(req.headers.host);
    const icon = b.logoUrl || b.faviconUrl;
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(
      JSON.stringify({
        name: b.appName,
        short_name: b.appName.slice(0, 30),
        start_url: '/dashboard/',
        scope: '/dashboard/',
        display: 'standalone',
        background_color: '#0f172a',
        theme_color: '#0f172a',
        icons: icon ? [{ src: icon, sizes: 'any', purpose: 'any' }] : [],
      }),
    );
  }),
);

// Branding for the signed-in user's workspace (agency clients on the platform
// domain still see their agency's brand once signed in).
publicRouter.get(
  '/branding/me',
  requireAuth,
  wrap(async (req, res) => {
    const { branding, agencyId } = await agencies.brandingForTenant(
      req.agent.tenantId,
    );
    // Names and colours only on the platform's domain: custom CSS can read what
    // is on the page, so it stays on the agency's own domain.
    const onAgencyDomain =
      agencyId &&
      (await agencies.agencyForHost(req.headers.host))?.id === agencyId;
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({
      ...branding,
      ...(onAgencyDomain ? {} : { customCss: '' }),
      agencyId,
    });
  }),
);

// ── Client billing (the agency's clients) ────────────────────────────────────
const clientRouter = express.Router();
clientRouter.use(
  requireAuth,
  applyWorkspaceOverride,
  wrap(async (req, res, next) => {
    req.clientAgency = await billing.agencyOfClient(req.agent.tenantId);
    if (!req.clientAgency)
      return res.status(404).json({ error: 'Not available' });
    next();
  }),
);

clientRouter.get(
  '/',
  requirePermission('billing', 'read'),
  wrap(async (req, res) => {
    const a = req.clientAgency;
    const tenantId = req.agent.tenantId;
    const branding = agencies.mergeBranding(a.branding);
    const [subs, offers, invoices, home, lock] = await Promise.all([
      billing.listSubscriptions(a.id, tenantId),
      billing.listOffers(a.id, { visibleOnly: true }),
      billing.clientInvoices(tenantId, a.id),
      billing.homeEntitlements(a.home_tenant_id),
      billing.clientLock(tenantId),
    ]);
    res.json({
      provider: {
        name: branding.appName,
        support_email: branding.supportEmail,
        support_url: branding.supportUrl,
      },
      lock,
      can_order: a.status === 'active' && !lock && home.features.payments,
      subscriptions: subs.map(({ last_error: _e, ...s }) => s),
      offers: offers.map((o) => ({
        id: o.id,
        kind: o.kind,
        name: o.name,
        description: o.description,
        price: o.price,
        currency: o.currency,
        billing: o.billing,
        features: o.features,
        limits: o.limits,
      })),
      invoices,
    });
  }),
);

clientRouter.post(
  '/order',
  requirePermission('billing', 'edit'),
  rateLimit({
    limit: 20,
    windowMs: 60 * 60 * 1000,
    key: (req) => req.agent.tenantId,
  }),
  wrap(async (req, res) => {
    if (await billing.clientLock(req.agent.tenantId))
      return res
        .status(403)
        .json({ error: 'Pay your open invoices before ordering' });
    res.status(201).json(
      await billing.orderService({
        agency: req.clientAgency,
        tenantId: req.agent.tenantId,
        offerId: req.body?.offer_id,
        by: req.agent.email,
      }),
    );
  }),
);

// ── Agency members ───────────────────────────────────────────────────────────
const router = express.Router();
router.use(
  requireAuth,
  wrap(async (req, res, next) => {
    await billing.ensureSchema();
    const m = await agencies.membershipFor(req.agent.id);
    if (!m)
      return res
        .status(403)
        .json({ error: 'You are not a member of an agency' });
    req.agency = m;
    req.auditExtra = { agencyId: m.id };
    next();
  }),
);
const ownerOnly = (req, res, next) =>
  req.agency.role === 'owner' || req.agency.role === 'admin'
    ? next()
    : res.status(403).json({ error: 'Agency admin role required' });
// For what an admin could use to act as someone else (scripts, ownership).
const strictOwner = (req, res, next) =>
  req.agency.role === 'owner'
    ? next()
    : res.status(403).json({ error: 'Only an agency owner can do this' });

router.get(
  '/',
  wrap(async (req, res) => {
    const a = req.agency;
    const [ws, dom] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS n FROM tenants WHERE agency_id = $1`,
        [a.id],
      ),
      pool.query(
        `SELECT COUNT(*)::int AS n FROM agency_domains WHERE agency_id = $1 AND status = 'active'`,
        [a.id],
      ),
    ]);
    res.json({
      id: a.id,
      name: a.name,
      slug: a.slug,
      role: a.role,
      status: a.status,
      home_tenant_id: a.home_tenant_id,
      max_workspaces: a.max_workspaces,
      branding: agencies.mergeBranding(a.branding),
      workspaces: ws.rows[0].n,
      active_domains: dom.rows[0].n,
      platform_host: agencies.platformHost(),
      overdue_lock_days: a.overdue_lock_days,
    });
  }),
);

router.patch(
  '/',
  ownerOnly,
  wrap(async (req, res) => {
    const { name, branding } = req.body || {};
    const patch = branding ? agencies.cleanBranding(branding) : {};
    const { rows } = await pool.query(
      `UPDATE agencies SET name = COALESCE($2, name), branding = branding || $3::jsonb, updated_at = NOW()
        WHERE id = $1 RETURNING id, name, branding`,
      [
        req.agency.id,
        name ? String(name).slice(0, 120) : null,
        JSON.stringify(patch),
      ],
    );
    agencies.clearHostCache();
    res.json({
      ...rows[0],
      branding: agencies.mergeBranding(rows[0].branding),
    });
  }),
);

// Workspaces
router.get(
  '/workspaces',
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT t.id, t.company_name, t.plan, t.account_status, t.subscription_status, t.max_agents_allowed,
              t.max_brands_allowed, t.conversation_limit, t.created_at,
              (SELECT s.offer_id FROM agency_subscriptions s
                WHERE s.tenant_id = t.id AND s.kind = 'plan' AND s.status = 'active') AS offer_id,
              (SELECT COUNT(*)::int FROM agents a WHERE a.tenant_id = t.id) AS agents,
              (SELECT COUNT(*)::int FROM conversations c WHERE c.tenant_id = t.id
                 AND c.created_at > date_trunc('month', NOW())) AS conversations_this_month
         FROM tenants t WHERE t.agency_id = $1 ORDER BY t.created_at DESC`,
      [req.agency.id],
    );
    res.json(rows);
  }),
);

router.post(
  '/workspaces',
  ownerOnly,
  wrap(async (req, res) => {
    const { company_name, admin_name, admin_email, offer_id } = req.body || {};
    if (!company_name?.trim() || !admin_email?.trim()) {
      return res
        .status(400)
        .json({ error: 'company_name and admin_email are required' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin_email))
      return res.status(400).json({ error: 'admin_email is not valid' });
    const offer = offer_id
      ? await billing.getOffer(req.agency.id, offer_id)
      : null;
    if (offer && offer.kind !== 'plan')
      return res.status(400).json({ error: 'Choose a plan, not a service' });
    const { rows: cnt } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM tenants WHERE agency_id = $1`,
      [req.agency.id],
    );
    if (cnt[0].n >= req.agency.max_workspaces) {
      return res.status(403).json({
        error: `Your agency can have up to ${req.agency.max_workspaces} workspaces. Contact the platform to raise the limit.`,
      });
    }
    const email = admin_email.trim().toLowerCase();
    const { rows: exists } = await pool.query(
      `SELECT 1 FROM agents WHERE lower(email) = $1`,
      [email],
    );
    if (exists.length || (await isReservedEmail(email)))
      return res
        .status(409)
        .json({ error: 'A user with that email already exists' });

    const client = await pool.connect();
    let tenant;
    let agentId;
    const rawToken = crypto.randomBytes(32).toString('hex');
    try {
      await client.query('BEGIN');
      // Creating several at once must not pass the limit.
      await client.query('SELECT 1 FROM agencies WHERE id = $1 FOR UPDATE', [
        req.agency.id,
      ]);
      const { rows: now } = await client.query(
        `SELECT COUNT(*)::int AS n FROM tenants WHERE agency_id = $1`,
        [req.agency.id],
      );
      if (now[0].n >= req.agency.max_workspaces)
        throw Object.assign(new Error('Your workspace limit is reached.'), {
          status: 403,
        });
      ({
        rows: [tenant],
      } = await client.query(
        `INSERT INTO tenants (company_name, agency_id, subscription_status, account_status)
         VALUES ($1, $2, 'active', 'active') RETURNING id, company_name, created_at`,
        [company_name.trim().slice(0, 200), req.agency.id],
      ));
      const hash = await bcrypt.hash(
        crypto.randomBytes(16).toString('hex'),
        10,
      );
      ({
        rows: [{ id: agentId }],
      } = await client.query(
        `INSERT INTO agents (tenant_id, name, email, role, password_hash, is_active)
         VALUES ($1, $2, $3, 'admin', $4, true) RETURNING id`,
        [
          tenant.id,
          (admin_name || email.split('@')[0]).trim().slice(0, 120),
          email,
          hash,
        ],
      ));
      await client.query(
        `INSERT INTO brands (tenant_id, brand_name) VALUES ($1, $2)`,
        [tenant.id, company_name.trim().slice(0, 200)],
      );
      await client.query(
        `INSERT INTO password_reset_tokens (agent_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
        [agentId, rawToken],
      );
      if (offer)
        await billing.subscribe(client, {
          agency: req.agency,
          tenantId: tenant.id,
          offer,
          by: req.agent.email,
        });
      else
        await billing.applyDefaultEntitlements(client, req.agency, tenant.id);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    if (offer) {
      const [sub] = await billing.listSubscriptions(req.agency.id, tenant.id);
      if (sub) await billing.billDue({ subscriptionId: sub.id });
    }
    const { appUrl } = await agencies.brandingForTenant(tenant.id);
    const link = `${appUrl || publicAppUrl(req)}/dashboard/?reset_token=${rawToken}`;
    const emailSent = await sendAgentInviteEmail({
      to: email,
      name: admin_name,
      inviteLink: link,
      companyName: tenant.company_name,
    });
    res.status(201).json({
      ...tenant,
      admin_email: email,
      invite_sent: emailSent,
      ...(emailSent ? {} : { invite_link: link }),
    });
  }),
);

router.patch(
  '/workspaces/:id',
  ownerOnly,
  wrap(async (req, res) => {
    const {
      account_status,
      max_agents_allowed,
      max_brands_allowed,
      conversation_limit,
    } = req.body || {};
    if (account_status && !STATUSES.includes(account_status))
      return res
        .status(400)
        .json({ error: 'account_status must be active or suspended' });
    const { rows: own } = await pool.query(
      `SELECT id FROM tenants WHERE id = $1 AND agency_id = $2`,
      [req.params.id, req.agency.id],
    );
    if (!own[0]) return res.status(404).json({ error: 'Workspace not found' });
    const num = (v) => {
      if (v === undefined || v === null || v === '') return null;
      const n = parseInt(v, 10);
      return Number.isFinite(n) ? Math.max(0, n) : null;
    };
    // Never above what the agency's own plan includes.
    const { limits } = billing.clamp(
      {
        limits: {
          max_agents_allowed: num(max_agents_allowed),
          max_brands_allowed: num(max_brands_allowed),
          conversation_limit: num(conversation_limit),
        },
      },
      await billing.homeEntitlements(req.agency.home_tenant_id),
    );
    const cap = (given, v) => (num(given) === null ? null : v);
    await pool.query(
      `UPDATE tenants SET account_status = COALESCE($2, account_status),
         max_agents_allowed = COALESCE($3, max_agents_allowed),
         max_brands_allowed = COALESCE($4, max_brands_allowed),
         conversation_limit = COALESCE($5, conversation_limit), updated_at = NOW()
       WHERE id = $1`,
      [
        req.params.id,
        account_status || null,
        cap(max_agents_allowed, limits.max_agents_allowed),
        cap(max_brands_allowed, limits.max_brands_allowed),
        cap(conversation_limit, limits.conversation_limit),
      ],
    );
    const { rows } = await pool.query(
      `SELECT id, company_name, plan, account_status, max_agents_allowed, max_brands_allowed, conversation_limit FROM tenants WHERE id = $1`,
      [req.params.id],
    );
    res.json(rows[0]);
  }),
);

router.post(
  '/workspaces/:id/offers',
  ownerOnly,
  wrap(async (req, res) => {
    const { rows: own } = await pool.query(
      `SELECT id FROM tenants WHERE id = $1 AND agency_id = $2 AND id <> $3`,
      [req.params.id, req.agency.id, req.agency.home_tenant_id],
    );
    if (!own[0]) return res.status(404).json({ error: 'Workspace not found' });
    await billing.assignOffer({
      agency: req.agency,
      tenantId: own[0].id,
      offerId: req.body?.offer_id,
      by: req.agent.email,
    });
    res
      .status(201)
      .json(await billing.listSubscriptions(req.agency.id, own[0].id));
  }),
);

// Plans, services and client billing
router.get(
  '/offers',
  wrap(async (req, res) => {
    const pay = require('../payments/service');
    const [offers, own, methods] = await Promise.all([
      billing.listOffers(req.agency.id),
      billing.homeEntitlements(req.agency.home_tenant_id),
      pay.availableMethods(req.agency.home_tenant_id),
    ]);
    res.json({
      offers,
      own_plan: own,
      modules: billing.MODULE_NAMES,
      limits: billing.LIMITS,
      payment_methods: methods.map((m) => m.label),
    });
  }),
);

router.post(
  '/offers',
  ownerOnly,
  wrap(async (req, res) =>
    res.status(201).json(await billing.createOffer(req.agency, req.body || {})),
  ),
);

router.patch(
  '/offers/:id',
  ownerOnly,
  wrap(async (req, res) =>
    res.json(
      await billing.updateOffer(req.agency, req.params.id, req.body || {}),
    ),
  ),
);

router.delete(
  '/offers/:id',
  ownerOnly,
  wrap(async (req, res) => {
    await billing.archiveOffer(req.agency.id, req.params.id);
    res.status(204).end();
  }),
);

router.get(
  '/subscriptions',
  wrap(async (req, res) =>
    res.json(await billing.listSubscriptions(req.agency.id)),
  ),
);

router.delete(
  '/subscriptions/:id',
  ownerOnly,
  wrap(async (req, res) => {
    await billing.cancelService(req.agency.id, req.params.id);
    res.status(204).end();
  }),
);

router.put(
  '/billing-settings',
  ownerOnly,
  wrap(async (req, res) => {
    const v = req.body?.overdue_lock_days;
    const days = v === null || v === '' || v === undefined ? null : Number(v);
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365))
      return res
        .status(400)
        .json({ error: 'Enter 0 to 365 days, or leave it empty' });
    await pool.query(
      `UPDATE agencies SET overdue_lock_days = $2, updated_at = NOW() WHERE id = $1`,
      [req.agency.id, days],
    );
    res.json({ overdue_lock_days: days });
  }),
);

// Custom JavaScript
router.get(
  '/custom-js',
  strictOwner,
  wrap(async (req, res) => res.json({ js: req.agency.custom_js || '' })),
);

router.put(
  '/custom-js',
  strictOwner,
  wrap(async (req, res) => {
    const js = agencies.cleanCustomJs(req.body?.js);
    await pool.query(
      `UPDATE agencies SET custom_js = $2, updated_at = NOW() WHERE id = $1`,
      [req.agency.id, js],
    );
    agencies.clearHostCache();
    res.json({ js: js || '' });
  }),
);

// Domains
router.get(
  '/domains',
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM agency_domains WHERE agency_id = $1 ORDER BY created_at`,
      [req.agency.id],
    );
    res.json(rows.map((d) => ({ ...d, dns: agencies.dnsInstructions(d) })));
  }),
);

router.post(
  '/domains',
  ownerOnly,
  wrap(async (req, res) => {
    const hostname = agencies.validateHostname(req.body?.hostname);
    const { rows: taken } = await pool.query(
      `SELECT agency_id FROM agency_domains WHERE hostname = $1`,
      [hostname],
    );
    // An unproven claim cannot keep the real owner out for more than a day.
    if (taken[0] && taken[0].agency_id !== req.agency.id) {
      const { rowCount } = await pool.query(
        `DELETE FROM agency_domains WHERE hostname = $1 AND status = 'pending'
           AND verified_at IS NULL AND created_at < NOW() - INTERVAL '1 day'`,
        [hostname],
      );
      if (rowCount) taken.length = 0;
    }
    if (taken[0])
      return res
        .status(409)
        .json({ error: 'That domain is already registered' });
    const { rows } = await pool.query(
      `INSERT INTO agency_domains (agency_id, hostname, verification_token) VALUES ($1,$2,$3) RETURNING *`,
      [req.agency.id, hostname, agencies.newVerificationToken()],
    );
    res
      .status(201)
      .json({ ...rows[0], dns: agencies.dnsInstructions(rows[0]) });
  }),
);

router.post(
  '/domains/:id/verify',
  ownerOnly,
  wrap(async (req, res) => {
    const d = await agencies.verifyDomain(req.params.id, req.agency.id);
    res.json({ ...d, dns: agencies.dnsInstructions(d) });
  }),
);

router.post(
  '/domains/:id/primary',
  ownerOnly,
  wrap(async (req, res) => {
    const { rowCount } = await pool.query(
      `UPDATE agency_domains SET is_primary = (id = $1) WHERE agency_id = $2 AND (id = $1 OR is_primary) AND
         EXISTS (SELECT 1 FROM agency_domains WHERE id = $1 AND agency_id = $2 AND status = 'active')`,
      [req.params.id, req.agency.id],
    );
    if (!rowCount)
      return res
        .status(400)
        .json({ error: 'Only an active domain can be primary' });
    res.json({ ok: true });
  }),
);

router.delete(
  '/domains/:id',
  ownerOnly,
  wrap(async (req, res) => {
    const d = await agencies.removeDomain(req.params.id, req.agency.id);
    if (!d) return res.status(404).json({ error: 'Domain not found' });
    res.status(204).end();
  }),
);

// Members
router.get(
  '/members',
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT m.agent_id, m.role, a.name, a.email, m.created_at
         FROM agency_members m JOIN agents a ON a.id = m.agent_id WHERE m.agency_id = $1 ORDER BY m.created_at`,
      [req.agency.id],
    );
    res.json(rows);
  }),
);

router.post(
  '/members',
  ownerOnly,
  wrap(async (req, res) => {
    const email = String(req.body?.email || '')
      .trim()
      .toLowerCase();
    const role = req.body?.role === 'owner' ? 'owner' : 'admin';
    if (role === 'owner' && req.agency.role !== 'owner')
      return res
        .status(403)
        .json({ error: 'Only an agency owner can add another owner' });
    const { rows } = await pool.query(
      `SELECT id FROM agents WHERE lower(email) = $1 AND tenant_id = $2`,
      [email, req.agency.home_tenant_id],
    );
    if (!rows[0])
      return res.status(400).json({
        error:
          'Invite this person to your own workspace (Team) first, then add them here.',
      });
    await pool.query(
      `INSERT INTO agency_members (agency_id, agent_id, role) VALUES ($1,$2,$3)
       ON CONFLICT (agency_id, agent_id) DO UPDATE SET role = EXCLUDED.role
         WHERE agency_members.role <> 'owner' OR $4`,
      [req.agency.id, rows[0].id, role, req.agency.role === 'owner'],
    );
    res.status(201).json({ agent_id: rows[0].id, role });
  }),
);

router.delete(
  '/members/:agentId',
  ownerOnly,
  wrap(async (req, res) => {
    if (req.params.agentId === req.agent.id)
      return res.status(400).json({ error: 'You cannot remove yourself' });
    const { rowCount } = await pool.query(
      `DELETE FROM agency_members WHERE agency_id = $1 AND agent_id = $2
         AND (role <> 'owner' OR $3)`,
      [req.agency.id, req.params.agentId, req.agency.role === 'owner'],
    );
    if (!rowCount) return res.status(404).json({ error: 'Member not found' });
    res.status(204).end();
  }),
);

// AI provider (bring your own key)
router.get(
  '/ai',
  wrap(async (req, res) => {
    const cfg = req.agency.ai_config_sealed
      ? openJson(req.agency.ai_config_sealed)
      : null;
    res.json({
      providers: Object.entries(AI_PROVIDERS).map(([id, model]) => ({
        id,
        defaultModel: model,
      })),
      config: cfg
        ? {
            provider: cfg.provider,
            model: cfg.model,
            apiKey: mask(cfg.apiKey, 4),
          }
        : null,
    });
  }),
);

router.put(
  '/ai',
  ownerOnly,
  wrap(async (req, res) => {
    const { provider, model, apiKey } = req.body || {};
    if (!AI_PROVIDERS[provider])
      return res
        .status(400)
        .json({ error: 'provider must be gemini, openai or anthropic' });
    const current = req.agency.ai_config_sealed
      ? openJson(req.agency.ai_config_sealed)
      : {};
    const key =
      apiKey || (current.provider === provider ? current.apiKey : null);
    if (!key || String(key).length < 20)
      return res.status(400).json({ error: 'apiKey is required' });
    const cfg = {
      provider,
      model: (model || AI_PROVIDERS[provider]).slice(0, 80),
      apiKey: String(key).trim(),
    };
    const { testProvider } = require('../lib/ai/providers');
    const test = await testProvider(cfg);
    if (!test.ok)
      return res
        .status(400)
        .json({ error: `The ${provider} key did not work: ${test.error}` });
    await pool.query(
      `UPDATE agencies SET ai_config_sealed = $2, updated_at = NOW() WHERE id = $1`,
      [req.agency.id, sealJson(cfg)],
    );
    res.json({
      provider: cfg.provider,
      model: cfg.model,
      apiKey: mask(cfg.apiKey, 4),
    });
  }),
);

router.delete(
  '/ai',
  ownerOnly,
  wrap(async (req, res) => {
    await pool.query(
      `UPDATE agencies SET ai_config_sealed = NULL, updated_at = NOW() WHERE id = $1`,
      [req.agency.id],
    );
    res.status(204).end();
  }),
);

// ── Super admin: agencies ────────────────────────────────────────────────────
const adminRouter = express.Router();
adminRouter.use(
  requireAuth,
  wrap(async (req, res, next) => {
    if (!(await isSuperAdminAgent(req.agent)))
      return res.status(403).json({ error: 'Super admin access required' });
    await agencies.ensureAgencySchema();
    next();
  }),
);

adminRouter.get(
  '/',
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT a.id, a.name, a.slug, a.status, a.max_workspaces, a.home_tenant_id, a.created_at,
              (SELECT COUNT(*)::int FROM tenants t WHERE t.agency_id = a.id) AS workspaces,
              (SELECT string_agg(hostname, ', ') FROM agency_domains d WHERE d.agency_id = a.id AND d.status = 'active') AS domains,
              (SELECT string_agg(ag.email, ', ') FROM agency_members m JOIN agents ag ON ag.id = m.agent_id WHERE m.agency_id = a.id) AS members
         FROM agencies a ORDER BY a.created_at DESC`,
    );
    res.json(rows);
  }),
);

adminRouter.post(
  '/',
  wrap(async (req, res) => {
    const { name, owner_email, max_workspaces } = req.body || {};
    if (!name?.trim() || !owner_email?.trim())
      return res
        .status(400)
        .json({ error: 'name and owner_email are required' });
    const { rows: ag } = await pool.query(
      `SELECT id, tenant_id FROM agents WHERE lower(email) = lower($1)`,
      [owner_email.trim()],
    );
    if (!ag[0])
      return res.status(400).json({
        error:
          'The owner must already have an account (create their workspace first).',
      });
    const { rows: dup } = await pool.query(
      `SELECT id FROM agencies WHERE home_tenant_id = $1`,
      [ag[0].tenant_id],
    );
    if (dup[0])
      return res
        .status(409)
        .json({ error: "That user's workspace is already an agency" });
    const slug = `${name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
    const { rows } = await pool.query(
      `INSERT INTO agencies (name, slug, home_tenant_id, max_workspaces, branding)
       VALUES ($1,$2,$3,$4, jsonb_build_object('appName', $1::text)) RETURNING *`,
      [
        name.trim().slice(0, 120),
        slug,
        ag[0].tenant_id,
        Number(max_workspaces) > 0 ? Number(max_workspaces) : 25,
      ],
    );
    await pool.query(
      `INSERT INTO agency_members (agency_id, agent_id, role) VALUES ($1,$2,'owner')`,
      [rows[0].id, ag[0].id],
    );
    res.status(201).json(rows[0]);
  }),
);

adminRouter.patch(
  '/:id',
  wrap(async (req, res) => {
    const { status, max_workspaces, name } = req.body || {};
    if (status && !STATUSES.includes(status))
      return res
        .status(400)
        .json({ error: 'status must be active or suspended' });
    const { rows } = await pool.query(
      `UPDATE agencies SET status = COALESCE($2, status), max_workspaces = COALESCE($3, max_workspaces),
         name = COALESCE($4, name), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [
        req.params.id,
        status || null,
        Number(max_workspaces) > 0 ? Number(max_workspaces) : null,
        name || null,
      ],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Agency not found' });
    agencies.clearHostCache();
    res.json(rows[0]);
  }),
);

module.exports = { router, publicRouter, clientRouter, adminRouter };
