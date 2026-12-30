/** Shared bits of the agency price list (agency console and client billing). */

// Same list as the server's payments/money.js.
const NO_DECIMALS = new Set(
  'bif clp djf gnf jpy kmf krw mga pyg rwf ugx vnd vuv xaf xof xpf'.split(' '),
);

export interface Offer {
  id: string;
  kind: 'plan' | 'service';
  name: string;
  description: string;
  price: number;
  price_major: string;
  currency: string;
  billing: 'month' | 'year' | 'one_time';
  trial_days: number;
  features: Record<string, boolean>;
  limits: Record<string, number | null>;
  visible: boolean;
  clients: number;
}

/** Formats minor units in any currency (some, like JPY, have no decimals). */
export function offerMoney(minor: number, currency: string): string {
  const fmt = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
  });
  const noDecimals = NO_DECIMALS.has(currency.toLowerCase());
  return fmt.format(minor / (noDecimals ? 1 : 100));
}

export function billingLabel(billing: string): string {
  if (billing === 'year') return 'per year';
  if (billing === 'one_time') return 'one time';
  return 'per month';
}

export interface OfferForm {
  kind: 'plan' | 'service';
  name: string;
  description: string;
  price: string;
  currency: string;
  billing: string;
  trial_days: string;
  features: Record<string, boolean>;
  limits: Record<string, string>;
  visible: boolean;
}

export function offerForm(kind: 'plan' | 'service', o?: Offer): OfferForm {
  return {
    kind,
    name: o?.name ?? '',
    description: o?.description ?? '',
    price: o?.price_major ?? '',
    currency: (o?.currency ?? 'usd').toUpperCase(),
    billing: o?.billing ?? 'month',
    trial_days: String(o?.trial_days ?? 0),
    features: { ...(o?.features ?? {}) },
    limits: Object.fromEntries(
      Object.entries(o?.limits ?? {}).map(([k, v]) => [
        k,
        v === null ? '' : String(v),
      ]),
    ),
    visible: o?.visible ?? true,
  };
}
