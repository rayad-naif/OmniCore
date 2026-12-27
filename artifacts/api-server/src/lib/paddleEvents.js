'use strict';

/** Pure helpers that read Paddle Billing payloads. */

// Paddle creates a transaction as soon as checkout opens (draft, ready). Only
// these states mean the customer finished checkout. A trial's $0 transaction
// completes too, once the card has been accepted.
const FINISHED_TRANSACTION = new Set(['paid', 'completed']);

const isFinishedTransaction = (transaction) =>
  FINISHED_TRANSACTION.has(transaction?.status);

/** Trial end of a subscription: Paddle reports trial dates per item. */
function subscriptionTrialEnd(subscription) {
  const items = Array.isArray(subscription?.items) ? subscription.items : [];
  for (const item of items) {
    if (item?.trial_dates?.ends_at) return item.trial_dates.ends_at;
  }
  return null;
}

module.exports = { isFinishedTransaction, subscriptionTrialEnd };
