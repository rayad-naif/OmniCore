// eslint-disable-next-line @typescript-eslint/no-require-imports
const { verifyEnv, publicAppUrl } = require('./lib/env');
verifyEnv();

import { createAppServer } from './app';
import { logger } from './lib/logger';
import { getStripeSync } from './lib/stripeClient';
const { startIntegrationWorkers } = require('./lib/integrations/dispatcher');
const { startVoiceWorkers } = require('./voice/context');
const { startHrmsWorkers } = require('./hrms');
const { startRdnsWorker } = require('./rdns/scheduler');
const { startStoresWorker } = require('./stores/worker');
const { startCampaignWorker } = require('./campaigns/worker');
const { startCalendarWorker } = require('./calendars/worker');
const { startAgencyBillingWorker } = require('./lib/agencyBilling');
const { getIo } = require('./services/socket.service');

/**
 * Initialize the Stripe schema + managed webhook and backfill synced data.
 * Non-fatal: the rest of the app must keep working even if Stripe isn't ready.
 */
async function initStripe(): Promise<void> {
  try {
    const { runMigrations } = await import('stripe-replit-sync');
    const databaseUrl = process.env['DATABASE_URL'];
    if (!databaseUrl) {
      logger.warn('DATABASE_URL missing — skipping Stripe init');
      return;
    }
    // The migration runner always targets the `stripe` schema internally.
    await runMigrations({ databaseUrl });

    const sync = await getStripeSync();
    const base = publicAppUrl();
    if (base) {
      const webhook = await sync.findOrCreateManagedWebhook(
        `${base}/api/stripe/webhook`,
      );
      logger.info(
        { webhook: webhook?.url ?? 'configured' },
        'stripe_webhook_ready',
      );
    } else {
      logger.warn(
        'PUBLIC_APP_URL/REPLIT_DOMAINS missing — skipping managed webhook setup',
      );
    }

    sync
      .syncBackfill()
      .then(() => logger.info('stripe_backfill_complete'))
      .catch((err: unknown) => logger.error({ err }, 'stripe_backfill_failed'));

    logger.info('stripe_init_complete');
  } catch (err) {
    logger.error({ err }, 'stripe_init_failed');
  }
}

const rawPort = process.env['PORT'];

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = createAppServer();

server.listen(port, () => {
  logger.info({ port }, 'Server listening');
  // Fire-and-forget: never block server startup on Stripe readiness.
  // Skip entirely when another billing provider (e.g. Paddle) is configured.
  // Integrations outbox + webhook delivery workers (disable per instance with
  // INTEGRATIONS_WORKER=false when running several API replicas).
  // AI Call Center sweep (speed-to-lead queue, CRM sync retries, stale calls).
  startVoiceWorkers();
  // HR module: Socket.io namespace /hrms + hourly attendance sweep (needs HRMS_MONGODB_URI).
  startHrmsWorkers({ io: getIo() });
  // Reverse DNS watchlist scheduler + forms crawler (RDNS_WORKER=false to disable).
  startRdnsWorker();
  startStoresWorker();
  startCampaignWorker();
  // SMS / WhatsApp inbox columns, so the inbox can show them from the first request.
  require('./channels/schema')
    .ensureSchema()
    .catch((err: unknown) => logger.error({ err }, 'channels_schema_failed'));
  startCalendarWorker();
  // Agencies: invoices for their clients.
  startAgencyBillingWorker();
  require('./workflows/service').startWorker();
  void startIntegrationWorkers().catch((err: unknown) =>
    logger.error({ err }, 'integration_workers_failed'),
  );
  const billingProvider = (
    process.env['BILLING_PROVIDER'] || 'paddle'
  ).toLowerCase();
  if (billingProvider === 'stripe') {
    void initStripe();
  } else {
    logger.info({ billingProvider }, 'stripe_init_skipped');
  }
});

server.on('error', (err: Error) => {
  logger.error({ err }, 'HTTP server error');
  process.exit(1);
});
