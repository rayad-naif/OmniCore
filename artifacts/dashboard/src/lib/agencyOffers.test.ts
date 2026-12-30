import { describe, expect, it } from 'vitest';
import {
  billingLabel,
  offerForm,
  offerMoney,
  type Offer,
} from './agencyOffers';

const offer: Offer = {
  id: 'o1',
  kind: 'plan',
  name: 'Pro',
  description: '',
  price: 4950,
  price_major: '49.50',
  currency: 'usd',
  billing: 'month',
  trial_days: 14,
  features: { ai: true },
  limits: { max_agents_allowed: 5, conversation_limit: null },
  visible: false,
  clients: 2,
};

describe('agency price list', () => {
  it('formats prices, also without decimals', () => {
    expect(offerMoney(4950, 'usd')).toBe('$49.50');
    expect(offerMoney(5000, 'JPY')).toBe('¥5,000');
  });

  it('names the billing period', () => {
    expect(['month', 'year', 'one_time'].map(billingLabel)).toEqual([
      'per month',
      'per year',
      'one time',
    ]);
  });

  it('fills the edit form, with empty for no limit', () => {
    expect(offerForm('plan', offer)).toMatchObject({
      price: '49.50',
      currency: 'USD',
      trial_days: '14',
      limits: { max_agents_allowed: '5', conversation_limit: '' },
      visible: false,
    });
    expect(offerForm('service')).toMatchObject({ kind: 'service', price: '' });
  });
});
