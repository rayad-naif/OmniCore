import { afterEach, describe, expect, it, vi } from 'vitest';

const paddle = require('./paddleClient.js');
const { changePlan } = require('./planChange.js');

const sub = (over: object = {}) => ({
  status: 'active',
  scheduled_change: null,
  items: [{ price: { id: 'pri_old' } }],
  ...over,
});
const mock = (subscription: object, preview: object = {}) =>
  vi
    .spyOn(paddle, 'paddleRequest')
    .mockImplementation(async (...args: unknown[]) => ({
      data: args[0] === 'GET' ? subscription : preview,
    }));
const change = (confirm: boolean) =>
  changePlan({ subscriptionId: 'sub_1', priceId: 'pri_new', confirm });

describe('changePlan', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('replaces the item on the same subscription', async () => {
    const req = mock(sub());
    expect(await change(true)).toEqual({ changed: true });
    expect(req.mock.calls[1]).toEqual([
      'PATCH',
      '/subscriptions/sub_1',
      {
        items: [{ price_id: 'pri_new', quantity: 1 }],
        proration_billing_mode: 'prorated_immediately',
        on_payment_failure: 'prevent_change',
      },
    ]);
  });

  it('only previews until the customer confirms', async () => {
    const req = mock(sub(), {
      currency_code: 'USD',
      next_billed_at: '2027-02-01T00:00:00Z',
      immediate_transaction: { details: { totals: { grand_total: '2500' } } },
      recurring_transaction_details: { totals: { grand_total: '9900' } },
    });
    expect(await change(false)).toEqual({
      preview: {
        trialing: false,
        currency: 'usd',
        dueNow: 2500,
        monthly: 9900,
        nextBilledAt: '2027-02-01T00:00:00Z',
      },
    });
    expect(req.mock.calls.map((c) => c[1])).toEqual([
      '/subscriptions/sub_1',
      '/subscriptions/sub_1/preview',
    ]);
  });

  it('charges nothing during a trial', async () => {
    const req = mock(sub({ status: 'trialing' }));
    await change(true);
    expect(req.mock.calls[1][2]).toMatchObject({
      proration_billing_mode: 'do_not_bill',
    });
  });

  it('opens a new checkout only when the subscription has ended', async () => {
    mock(sub({ status: 'canceled' }));
    expect(await change(true)).toBeNull();
  });

  it.each([
    ['past due', { status: 'past_due' }],
    ['paused', { status: 'paused' }],
    ['ending', { scheduled_change: { action: 'cancel' } }],
    ['already on the plan', { items: [{ price: { id: 'pri_new' } }] }],
  ])('refuses when %s', async (_name, over) => {
    const req = mock(sub(over));
    await expect(change(true)).rejects.toMatchObject({ status: 409 });
    expect(req).toHaveBeenCalledTimes(1);
  });
});
