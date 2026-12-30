import { Router, type IRouter, type RequestHandler } from 'express';
import healthRouter from './health';

/**
 * CJS controller/router imports.
 * esbuild handles CJS↔ESM interop at bundle time via the banner's
 * globalThis.require shim.  TypeScript's require() is available because
 * "types": ["node"] is set in tsconfig.json.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const authRouter: IRouter = require('../controllers/auth.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const signupRouter: IRouter = require('../controllers/signup.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const contactRouter: IRouter = require('../controllers/contact.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const tenantRouter: IRouter = require('../controllers/tenant.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const conversationsRouter: IRouter = require('../controllers/conversations.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const aiRouter: IRouter = require('../routes/ai.router');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const billingRouter: IRouter = require('../routes/billing.router');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const widgetRouter: IRouter = require('../controllers/widget.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const agentsRouter: IRouter = require('../controllers/agents.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const superAdminRouter: IRouter = require('../controllers/super-admin.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const contactsRouter: IRouter = require('../controllers/contacts.controller');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const cannedResponsesRouter: IRouter = require('../controllers/canned-responses.controller');

// Email webhook — exposes `router` and `setIo` to allow socket injection
// eslint-disable-next-line @typescript-eslint/no-require-imports
const emailWebhook: {
  router: IRouter;
  setIo: (io: unknown) => void;
} = require('../controllers/email.webhook.controller');

const auditRoutes: {
  workspaceRouter: IRouter;
  platformRouter: IRouter;
} = require('../controllers/audit.controller');

const integrations: {
  router: IRouter;
  publicRouter: IRouter;
} = require('../controllers/integrations.controller');

const publicApiRouter: IRouter = require('./publicApi');

const agencyRoutes: {
  router: IRouter;
  publicRouter: IRouter;
  clientRouter: IRouter;
  adminRouter: IRouter;
} = require('../controllers/agency.controller');

const copilotRouter: IRouter = require('../controllers/copilot.controller');

const voiceRoutes: {
  router: IRouter;
  publicRouter: IRouter;
} = require('../voice/routes');

const hrmsModule: {
  hrmsRouter: () => IRouter;
} = require('../hrms');
const hrmsAdmin: {
  superAdminRouter: IRouter;
} = require('../hrms/admin.routes');
const rdnsRouter: IRouter = require('../rdns/routes');
const storesRouter: IRouter = require('../stores/routes');
const storesAdminRouter: IRouter = require('../stores/admin');
const paymentsRouter: IRouter = require('../payments/routes');
const paymentsPublic: { router: IRouter } = require('../payments/public');
const campaigns: {
  router: IRouter;
  publicRouter: IRouter;
} = require('../campaigns/routes');
const calendars: {
  router: IRouter;
  publicRouter: IRouter;
} = require('../calendars/routes');
const pos: {
  router: IRouter;
  publicRouter: IRouter;
} = require('../pos/routes');
const communities: {
  router: IRouter;
  portal: IRouter;
} = require('../communities/routes');
const chat: { router: IRouter } = require('../chat/routes');
const channels: { router: IRouter } = require('../channels/routes');
const meta: { router: IRouter } = require('../meta/routes');
const crm: { router: IRouter } = require('../crm/routes');
const workflows: { router: IRouter } = require('../workflows/routes');
const sites: { router: IRouter } = require('../sites/routes');

const modules: {
  moduleGate: RequestHandler;
  getTenantModules: (tenantId: string) => Promise<string[] | null>;
} = require('../lib/modules');
const {
  requireAuth,
  applyWorkspaceOverride,
}: {
  requireAuth: RequestHandler;
  applyWorkspaceOverride: RequestHandler;
} = require('../middleware/auth');

const router: IRouter = Router();

// ── Health (unauthenticated) ──────────────────────────────────────────────────
router.use(healthRouter);

// ── Auth (no token required) ─────────────────────────────────────────────────
router.use('/auth', authRouter);

// ── Signup (unauthenticated, public) ─────────────────────────────────────────
router.use('/auth/signup', signupRouter);

// ── Marketing site contact form (unauthenticated, public) ────────────────────
router.use('/contact', contactRouter);

// ── Widget — unauthenticated, CORS * (embedded on customer sites) ─────────────
router.use('/widget', widgetRouter);

// ── Products outside the workspace's plan are refused from here on ────────────
router.use(modules.moduleGate);
router.get(
  '/modules',
  requireAuth,
  applyWorkspaceOverride,
  (req, res, next) => {
    const { tenantId } = (req as typeof req & { agent: { tenantId: string } })
      .agent;
    modules
      .getTenantModules(tenantId)
      .then((list) => res.json({ modules: list }))
      .catch(next);
  },
);

// ── Core domain routes (requireAuth enforced inside each sub-router) ──────────
router.use('/tenants', tenantRouter);
router.use('/conversations', conversationsRouter);
router.use('/ai', aiRouter);
router.use('/agents', agentsRouter);
// Integrations: public OAuth callback first (no session), then the authenticated API.
router.use('/integrations', integrations.publicRouter);
router.use('/integrations', integrations.router);
// Campaigns: public unsubscribe + SMS replies first, then the signed-in API.
router.use('/campaigns', campaigns.publicRouter);
router.use('/campaigns', campaigns.router);
// Calendars: signed-in API and the public booking API.
router.use('/calendars', calendars.router);
router.use('/book', calendars.publicRouter);
// Point of sale: public digital receipts, then the signed-in API.
router.use('/pos', pos.publicRouter);
router.use('/pos', pos.router);
// Communities: staff management, and the members' portal API.
router.use('/communities', communities.router);
router.use('/community', communities.portal);
// Team chat for staff.
router.use('/chat', chat.router);
// SMS and WhatsApp conversations in the inbox.
router.use('/channels', channels.router);
// Facebook & Instagram: Messenger, Instagram DMs, Lead Ads and Ads Manager.
router.use('/meta', meta.router);
// CRM: pipelines, deals, tasks and contact tags.
router.use('/crm', crm.router);
// Workflow automation.
router.use('/workflows', workflows.router);
// Websites and funnels.
router.use('/sites', sites.router);

// Public REST API v1 (workspace API keys)
router.use('/v1', publicApiRouter);

// White-label branding (public), agency console, AI copilot
router.use('/', agencyRoutes.publicRouter);
router.use('/agency', agencyRoutes.router);
router.use('/client-billing', agencyRoutes.clientRouter);
router.use('/copilot', copilotRouter);

// AI Call Center: provider callbacks (public, signature-checked) before the signed-in API
router.use('/voice', voiceRoutes.publicRouter);
router.use('/voice', voiceRoutes.router);

// Invoicing & payments (ported InvoiceNow): customer pay API (public) and the
// signed-in workspace API (plan-gated).
router.use('/pay', paymentsPublic.router);
router.use('/payments', paymentsRouter);
// Online stores (hosted WooCommerce + connected stores).
router.use('/stores', storesRouter);

// HR module (ported GHL-HRMS): own sign-in, plan-gated per workspace.
router.use('/hrms', hrmsModule.hrmsRouter());

router.use('/audit-logs', auditRoutes.workspaceRouter);
// Must precede the general super-admin router so its guard handles these paths.
router.use('/super-admin/audit-logs', auditRoutes.platformRouter);
router.use('/super-admin/agencies', agencyRoutes.adminRouter);
router.use('/super-admin/hrms', hrmsAdmin.superAdminRouter);
// Reverse DNS tool (ported reverse-dns-tool): platform super admins only.
router.use('/super-admin/rdns', rdnsRouter);
router.use('/super-admin/stores', storesAdminRouter);
router.use('/super-admin', superAdminRouter);
router.use('/contacts', contactsRouter);
router.use('/canned-responses', cannedResponsesRouter);

// ── Billing + checkout + LS webhook (mounted at /api level) ──────────────────
// billing.router.js handles: /checkout, /billing/*, /webhooks/lemonsqueezy
router.use('/', billingRouter);

// ── Inbound email webhook ─────────────────────────────────────────────────────
router.use('/webhooks', emailWebhook.router);

export { emailWebhook };
export default router;
