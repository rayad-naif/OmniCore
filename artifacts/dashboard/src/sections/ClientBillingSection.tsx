import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AuthFetch } from './AuditLogSection';
import { billingLabel, offerMoney } from '../lib/agencyOffers';

interface ClientBilling {
  provider: {
    name: string;
    support_email: string | null;
    support_url: string | null;
  };
  lock: string | null;
  can_order: boolean;
  subscriptions: {
    id: string;
    offer_id: string;
    kind: 'plan' | 'service';
    name: string;
    price: number;
    currency: string;
    billing: string;
    next_invoice_on: string | null;
  }[];
  offers: {
    id: string;
    kind: 'plan' | 'service';
    name: string;
    description: string;
    price: number;
    currency: string;
    billing: string;
  }[];
  invoices: {
    id: string;
    number: string;
    title: string;
    status: string;
    total: number;
    balance: number;
    currency: string;
    due_on: string | null;
    pay_url: string;
  }[];
}

const card = 'bg-white border border-slate-200 rounded-xl p-5';
const button =
  'px-3 py-1.5 bg-sky-600 text-white text-xs font-medium rounded-lg hover:bg-sky-700 disabled:opacity-50';

/**
 * Billing for an agency's client: the agency's plan, services and invoices.
 * Other workspaces get `fallback`, the platform's own billing page.
 */
export function ClientBillingSection({
  authFetch,
  canEdit,
  fallback,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  fallback: ReactNode;
}) {
  const [data, setData] = useState<ClientBilling | null>(null);
  const [state, setState] = useState<'loading' | 'client' | 'other' | 'error'>(
    'loading',
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await authFetch('/api/client-billing');
      if (r.status === 404) return setState('other');
      if (!r.ok) return setState('error');
      setData(await r.json());
      setState('client');
    } catch {
      setState('error');
    }
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);

  async function order(id: string) {
    setBusy(id);
    setError(null);
    const r = await authFetch('/api/client-billing/order', {
      method: 'POST',
      body: JSON.stringify({ offer_id: id }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) return setError(d.error || 'Could not place the order.');
    if (d.pay_url) window.open(d.pay_url, '_blank', 'noopener');
    void load();
  }

  if (state === 'other') return <>{fallback}</>;
  if (state === 'loading')
    return (
      <div className="flex-1 p-6 bg-slate-50 text-xs text-slate-500">
        <RefreshCw size={12} className="animate-spin inline mr-2" />
        Loading billing…
      </div>
    );
  if (state === 'error' || !data)
    return (
      <div className="flex-1 p-6 bg-slate-50 text-xs text-red-600">
        Billing could not be loaded.{' '}
        <button className="underline" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );

  const plan = data.subscriptions.find((s) => s.kind === 'plan');
  const services = data.subscriptions.filter((s) => s.kind === 'service');
  const plans = data.offers.filter((o) => o.kind === 'plan');
  const forSale = data.offers.filter(
    (o) =>
      o.kind === 'service' &&
      (o.billing === 'one_time' || !services.some((s) => s.offer_id === o.id)),
  );
  const { name, support_email, support_url } = data.provider;
  const price = (o: { price: number; currency: string; billing: string }) =>
    `${offerMoney(o.price, o.currency)} ${billingLabel(o.billing)}`;

  return (
    <div className="flex-1 overflow-auto p-6 bg-slate-50">
      <div className="max-w-4xl space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Billing</h2>
          <p className="text-xs text-slate-500">
            Your plan and services from {name}
          </p>
        </div>
        {error && (
          <div className="p-3 bg-red-50 rounded-lg text-xs text-red-600">
            {error}
          </div>
        )}

        <div className={card}>
          <p className="text-xs text-slate-500">Your plan</p>
          <p className="text-lg font-semibold text-slate-900">
            {plan ? plan.name : 'No plan set'}
          </p>
          {plan && (
            <p className="text-xs text-slate-500">
              {price(plan)}
              {plan.next_invoice_on
                ? ` · Next invoice ${plan.next_invoice_on}`
                : ''}
            </p>
          )}
          {(support_email || support_url) && (
            <p className="text-xs text-slate-500 mt-2">
              To change your plan, contact{' '}
              <a
                className="text-sky-600 underline"
                href={
                  support_email ? `mailto:${support_email}` : support_url || ''
                }
                target="_blank"
                rel="noopener noreferrer"
              >
                {name}
              </a>
              .
            </p>
          )}
        </div>

        <div className={`${card} overflow-x-auto`}>
          <h3 className="text-sm font-semibold text-slate-900 mb-2">
            Invoices
          </h3>
          {data.invoices.length === 0 && (
            <p className="text-xs text-slate-500">No invoices yet.</p>
          )}
          <table className="w-full text-xs">
            <tbody>
              {data.invoices.map((i) => (
                <tr key={i.id} className="border-t border-slate-100">
                  <td className="py-2 pr-2 font-medium text-slate-800">
                    {i.number}
                  </td>
                  <td className="pr-2">{i.title}</td>
                  <td className="pr-2">{offerMoney(i.total, i.currency)}</td>
                  <td className="pr-2 text-slate-500">
                    {i.balance > 0 && i.due_on ? `Due ${i.due_on}` : ''}
                  </td>
                  <td className="pr-2 capitalize">
                    {i.status === 'sent'
                      ? 'unpaid'
                      : i.status.replace(/_/g, ' ')}
                  </td>
                  <td className="text-right">
                    <a
                      className={
                        i.balance > 0 && i.status !== 'void'
                          ? button
                          : 'text-sky-600 underline'
                      }
                      href={i.pay_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {i.balance > 0 && i.status !== 'void' ? 'Pay' : 'View'}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {services.length > 0 && (
          <div className={card}>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">
              Your services
            </h3>
            {services.map((s) => (
              <p key={s.id} className="text-xs text-slate-600 py-1">
                <strong className="text-slate-800">{s.name}</strong> ·{' '}
                {price(s)}
              </p>
            ))}
          </div>
        )}

        {[
          { title: 'Services you can add', items: forSale, orderable: true },
          { title: 'Plans', items: plans, orderable: false },
        ]
          .filter((g) => g.items.length > 0)
          .map((g) => (
            <div key={g.title}>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                {g.title}
              </h3>
              <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
                {g.items.map((o) => (
                  <div key={o.id} className={`${card} flex flex-col`}>
                    <p className="text-sm font-semibold text-slate-900">
                      {o.name}
                    </p>
                    <p className="text-sm text-slate-700 mt-1">{price(o)}</p>
                    <p className="text-xs text-slate-500 mt-2 flex-1 whitespace-pre-line">
                      {o.description}
                    </p>
                    {g.orderable && data.can_order && canEdit && (
                      <button
                        className={`${button} mt-3 self-start`}
                        disabled={busy === o.id}
                        onClick={() => void order(o.id)}
                      >
                        {o.price > 0 ? 'Order and pay' : 'Add'}
                      </button>
                    )}
                    {!g.orderable && plan?.offer_id === o.id && (
                      <p className="text-xs text-emerald-600 mt-3">
                        Your current plan
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
