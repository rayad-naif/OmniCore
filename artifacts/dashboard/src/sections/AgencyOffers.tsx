import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { AuthFetch } from './AuditLogSection';
import {
  billingLabel,
  offerForm,
  offerMoney,
  type Offer,
  type OfferForm,
} from '../lib/agencyOffers';
import {
  Banner,
  card,
  danger,
  errorOf,
  field,
  ghost,
  primary,
  type Msg,
} from './agencyUi';

interface PriceList {
  offers: Offer[];
  own_plan: {
    features: Record<string, boolean>;
    limits: Record<string, number | null>;
  };
  modules: Record<string, string>;
  limits: Record<string, string>;
  payment_methods: string[];
}
interface Sub {
  id: string;
  company_name: string;
  kind: string;
  name: string;
  price: number;
  currency: string;
  billing: string;
  next_invoice_on: string | null;
  last_error: string | null;
}

function OfferEditor({
  list,
  form,
  setForm,
  onSubmit,
  onCancel,
  editing,
}: {
  list: PriceList;
  form: OfferForm;
  setForm: (f: OfferForm) => void;
  onSubmit: () => void;
  onCancel: () => void;
  editing: boolean;
}) {
  const isPlan = form.kind === 'plan';
  const label = 'block text-xs text-slate-600';
  return (
    <form
      className={`${card} grid sm:grid-cols-2 gap-3`}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <h3 className="sm:col-span-2 text-sm font-semibold text-slate-900">
        {editing ? 'Edit' : 'New'} {form.kind}
      </h3>
      <label className={label}>
        Name
        <input
          className={`${field} mt-1`}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder={isPlan ? 'Pro' : 'Social media management'}
          required
        />
      </label>
      <div className="grid grid-cols-3 gap-2">
        <label className={label}>
          Price
          <input
            className={`${field} mt-1`}
            type="number"
            min={0}
            step="0.01"
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            required
          />
        </label>
        <label className={label}>
          Currency
          <input
            className={`${field} mt-1 uppercase`}
            maxLength={3}
            value={form.currency}
            onChange={(e) => setForm({ ...form, currency: e.target.value })}
            required
          />
        </label>
        <label className={label}>
          Billed
          <select
            className={`${field} mt-1`}
            value={form.billing}
            onChange={(e) => setForm({ ...form, billing: e.target.value })}
          >
            <option value="month">Monthly</option>
            <option value="year">Yearly</option>
            {!isPlan && <option value="one_time">One time</option>}
          </select>
        </label>
      </div>
      <label className={`${label} sm:col-span-2`}>
        Description
        <textarea
          className="w-full mt-1 h-16 p-2 text-sm border border-slate-200 rounded-lg"
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </label>
      {isPlan && (
        <>
          <fieldset className="text-xs text-slate-600 space-y-1">
            <legend className="mb-1">What the client can use</legend>
            {Object.entries(list.modules).map(([k, name]) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!list.own_plan.features[k]}
                  checked={Boolean(form.features[k])}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      features: { ...form.features, [k]: e.target.checked },
                    })
                  }
                />
                {name}
                {!list.own_plan.features[k] && (
                  <span className="text-slate-400">(not in your plan)</span>
                )}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(list.limits).map(([k, name]) => {
              const own = list.own_plan.limits[k];
              return (
                <label key={k} className={label}>
                  {name}
                  <input
                    className={`${field} mt-1`}
                    type="number"
                    min={0}
                    max={own ?? undefined}
                    placeholder={own === null ? 'No limit' : `Up to ${own}`}
                    value={form.limits[k] ?? ''}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        limits: { ...form.limits, [k]: e.target.value },
                      })
                    }
                  />
                </label>
              );
            })}
          </div>
        </>
      )}
      <label className={label}>
        Free days before the first invoice
        <input
          className={`${field} mt-1`}
          type="number"
          min={0}
          max={365}
          value={form.trial_days}
          onChange={(e) => setForm({ ...form, trial_days: e.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-slate-700">
        <input
          type="checkbox"
          checked={form.visible}
          onChange={(e) => setForm({ ...form, visible: e.target.checked })}
        />
        Show on your clients' Billing page
      </label>
      {editing && (
        <p className="sm:col-span-2 text-[11px] text-slate-500">
          Clients who already have this keep the price they started with.
          {isPlan ? ' Changes to what they can use apply right away.' : ''}
        </p>
      )}
      <div className="sm:col-span-2 flex gap-2">
        <button className={primary}>Save</button>
        <button type="button" className={ghost} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The agency's price list, who is on what, and overdue rules. */
export function AgencyOffers({
  authFetch,
  overdueLockDays,
}: {
  authFetch: AuthFetch;
  overdueLockDays: number | null;
}) {
  const [list, setList] = useState<PriceList | null>(null);
  const [subs, setSubs] = useState<Sub[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [form, setForm] = useState<OfferForm | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [lockDays, setLockDays] = useState(
    overdueLockDays === null ? '' : String(overdueLockDays),
  );

  const load = useCallback(async () => {
    const [o, s] = await Promise.all([
      authFetch('/api/agency/offers'),
      authFetch('/api/agency/subscriptions'),
    ]);
    if (o.ok) setList(await o.json());
    else setMsg({ ok: false, text: await errorOf(o) });
    if (s.ok) setSubs(await s.json());
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);

  async function send(
    url: string,
    method: string,
    body: unknown,
    done: string,
  ) {
    const r = await authFetch(url, {
      method,
      body: body ? JSON.stringify(body) : undefined,
    });
    setMsg(
      r.ok ? { ok: true, text: done } : { ok: false, text: await errorOf(r) },
    );
    if (r.ok) void load();
    return r.ok;
  }

  if (!list) return <Banner msg={msg} />;

  const start = (kind: 'plan' | 'service', o?: Offer) => {
    setEditId(o?.id ?? null);
    setForm(offerForm(kind, o));
  };

  return (
    <div className="space-y-4">
      <Banner msg={msg} />
      {!list.own_plan.features.payments ? (
        <div className="p-3 rounded-lg text-xs bg-amber-50 text-amber-800">
          Your plan does not include Invoices &amp; Payments, so clients are not
          billed automatically.
        </div>
      ) : list.payment_methods.length === 0 ? (
        <div className="p-3 rounded-lg text-xs bg-amber-50 text-amber-800">
          Connect a payment method under Invoices &amp; Payments. Without one,
          your clients get invoices they cannot pay online.
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          Clients pay you through {list.payment_methods.join(', ')}.
        </p>
      )}

      {form ? (
        <OfferEditor
          list={list}
          form={form}
          setForm={setForm}
          editing={Boolean(editId)}
          onCancel={() => setForm(null)}
          onSubmit={async () => {
            const ok = await send(
              editId ? `/api/agency/offers/${editId}` : '/api/agency/offers',
              editId ? 'PATCH' : 'POST',
              form,
              'Saved.',
            );
            if (ok) setForm(null);
          }}
        />
      ) : (
        <div className="flex gap-2">
          <button className={primary} onClick={() => start('plan')}>
            <Plus size={12} /> New plan
          </button>
          <button className={ghost} onClick={() => start('service')}>
            <Plus size={12} /> New service
          </button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {list.offers.map((o) => (
          <div key={o.id} className={`${card} flex flex-col`}>
            <p className="text-[11px] text-slate-500 capitalize">{o.kind}</p>
            <p className="text-sm font-semibold text-slate-900">{o.name}</p>
            <p className="text-sm text-slate-700">
              {offerMoney(o.price, o.currency)} {billingLabel(o.billing)}
            </p>
            <p className="text-xs text-slate-500 mt-1 flex-1 whitespace-pre-line">
              {o.description}
            </p>
            <p className="text-[11px] text-slate-500 mt-2">
              {o.clients} client{o.clients === 1 ? '' : 's'}
              {o.visible ? '' : ' · hidden from clients'}
            </p>
            <div className="flex gap-2 mt-3">
              <button className={ghost} onClick={() => start(o.kind, o)}>
                <Pencil size={12} /> Edit
              </button>
              <button
                className={danger}
                aria-label={`Stop selling ${o.name}`}
                onClick={() =>
                  confirm(
                    `Stop selling ${o.name}? Clients who have it keep it.`,
                  ) &&
                  void send(
                    `/api/agency/offers/${o.id}`,
                    'DELETE',
                    null,
                    'No longer for sale.',
                  )
                }
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className={`${card} overflow-x-auto`}>
        <h3 className="text-sm font-semibold text-slate-900 mb-2">
          What your clients have
        </h3>
        {subs.length === 0 && (
          <p className="text-xs text-slate-500">
            Nothing yet. Put a client on a plan under Client workspaces.
          </p>
        )}
        <table className="w-full text-xs">
          <tbody>
            {subs.map((s) => (
              <tr key={s.id} className="border-t border-slate-100">
                <td className="py-2 pr-2 font-medium text-slate-800">
                  {s.company_name}
                </td>
                <td className="pr-2">{s.name}</td>
                <td className="pr-2">
                  {offerMoney(s.price, s.currency)} {billingLabel(s.billing)}
                </td>
                <td className="pr-2 text-slate-500">
                  {s.last_error ? (
                    <span className="text-red-600">{s.last_error}</span>
                  ) : s.next_invoice_on ? (
                    `Next invoice ${s.next_invoice_on}`
                  ) : (
                    ''
                  )}
                </td>
                <td className="text-right">
                  {s.kind === 'service' && (
                    <button
                      className={danger}
                      onClick={() =>
                        confirm(`Stop ${s.name} for ${s.company_name}?`) &&
                        void send(
                          `/api/agency/subscriptions/${s.id}`,
                          'DELETE',
                          null,
                          'Service stopped.',
                        )
                      }
                    >
                      Stop
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form
        className={`${card} flex flex-wrap items-end gap-2`}
        onSubmit={(e) => {
          e.preventDefault();
          void send(
            '/api/agency/billing-settings',
            'PUT',
            { overdue_lock_days: lockDays === '' ? null : Number(lockDays) },
            'Saved.',
          );
        }}
      >
        <label className="text-xs text-slate-600">
          Lock a client's workspace when a plan invoice is this many days
          overdue (empty = never)
          <input
            className={`${field} mt-1 max-w-[120px] block`}
            type="number"
            min={0}
            max={365}
            value={lockDays}
            onChange={(e) => setLockDays(e.target.value)}
          />
        </label>
        <button className={primary}>Save</button>
      </form>
    </div>
  );
}
