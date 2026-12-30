'use strict';

/**
 * planChange.js
 * Moves an existing Paddle subscription to another plan. Opening a new checkout
 * instead would leave the customer with two subscriptions, both charged.
 */

const paddle = require('./paddleClient');

function refuse(message) {
  const err = new Error(message);
  err.status = 409;
  throw err;
}

const cents = (v) =>
  v === undefined || v === null || !Number.isFinite(Number(v))
    ? null
    : Number(v);

/**
 * Previews the change, or makes it when `confirm` is true.
 * Returns null when the subscription has ended, so the caller opens a checkout.
 */
async function changePlan({ subscriptionId, priceId, confirm }) {
  const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
  const { data: sub } = await paddle.paddleRequest('GET', path);

  if (sub.status === 'canceled') return null;
  if (sub.status === 'past_due')
    refuse(
      'Your last payment did not go through. Pay it under Manage Billing, then change your plan.',
    );
  if (sub.status === 'paused')
    refuse(
      'Your subscription is paused. Resume it under Manage Billing, then change your plan.',
    );
  if (sub.scheduled_change)
    refuse(
      'Your subscription is set to end or pause. Undo that under Manage Billing, then change your plan.',
    );
  if (sub.items?.some((i) => i.price?.id === priceId))
    refuse('Your subscription is already on this plan.');

  const trialing = sub.status === 'trialing';
  const body = {
    // The complete list: whatever is left out is removed.
    items: [{ price_id: priceId, quantity: 1 }],
    // Paddle accepts only do_not_bill during a trial.
    proration_billing_mode: trialing ? 'do_not_bill' : 'prorated_immediately',
  };

  if (confirm) {
    await paddle.paddleRequest('PATCH', path, {
      ...body,
      ...(trialing ? {} : { on_payment_failure: 'prevent_change' }),
    });
    return { changed: true };
  }

  const { data: preview } = await paddle.paddleRequest(
    'PATCH',
    `${path}/preview`,
    body,
  );
  const now = preview.immediate_transaction?.details?.totals;
  return {
    preview: {
      trialing,
      currency: String(preview.currency_code || 'USD').toLowerCase(),
      // null when Paddle does not say; the dashboard then shows no amount.
      dueNow: trialing ? 0 : cents(now?.grand_total ?? now?.total),
      monthly: cents(
        preview.recurring_transaction_details?.totals?.grand_total ??
          preview.recurring_transaction_details?.totals?.total,
      ),
      nextBilledAt: preview.next_billed_at || null,
    },
  };
}

module.exports = { changePlan };
