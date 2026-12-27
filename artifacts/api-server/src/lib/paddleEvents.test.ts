import { describe, expect, it } from 'vitest';

const {
  isFinishedTransaction,
  subscriptionTrialEnd,
} = require('./paddleEvents.js');

describe('isFinishedTransaction', () => {
  it.each(['paid', 'completed'])('accepts %s', (status) => {
    expect(isFinishedTransaction({ status })).toBe(true);
  });

  it.each(['draft', 'ready', 'billed', 'canceled', 'past_due', undefined])(
    'rejects %s, so an opened checkout never creates a workspace',
    (status) => {
      expect(isFinishedTransaction({ status })).toBe(false);
    },
  );

  it('rejects a missing transaction', () => {
    expect(isFinishedTransaction(undefined)).toBe(false);
  });
});

describe('subscriptionTrialEnd', () => {
  it('reads the trial end from the subscription items', () => {
    const ends_at = '2027-01-10T00:00:00Z';
    expect(
      subscriptionTrialEnd({
        items: [{ trial_dates: null }, { trial_dates: { ends_at } }],
      }),
    ).toBe(ends_at);
  });

  it('returns null without a trial', () => {
    expect(subscriptionTrialEnd({ items: [{ trial_dates: null }] })).toBeNull();
    expect(subscriptionTrialEnd({})).toBeNull();
  });
});
