import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { AuthFetch, Boot, Outlet } from './shared';
import {
  api,
  btnGhost,
  btnPrimary,
  Field,
  fmtQty,
  input,
  Modal,
  money,
  Notice,
  toMajor,
  toMinor,
} from './shared';

interface SaleRow {
  id: string;
  number: string;
  status: string;
  total: number;
  currency: string;
  customer_name: string;
  customer_phone: string;
  cashier_email: string;
  created_at: string;
  refunded_total: number;
  outlet_name: string;
  methods: string | null;
}
interface SaleFull {
  id: string;
  number: string;
  status: string;
  total: number;
  currency: string;
  receipt_url: string;
  outlet_id: string;
  lines: {
    id: string;
    name: string;
    qty: string;
    returned_qty: string;
    total: number;
    unit_price: number;
  }[];
  payments: { method: string; amount: number; reference: string }[];
}

export function SalesTab({
  authFetch,
  boot,
  registerId,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  registerId: string;
}) {
  const [q, setQ] = useState('');
  const [outletId, setOutletId] = useState('');
  const [list, setList] = useState<SaleRow[]>([]);
  const [open, setOpen] = useState<SaleFull | null>(null);
  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (outletId) p.set('outletId', outletId);
    setList(await api<SaleRow[]>(authFetch, `/api/pos/sales?${p}`));
  }, [authFetch, q, outletId]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap gap-2">
        <input
          className={`${input} max-w-xs`}
          placeholder="Receipt no., customer name or phone"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search sales"
        />
        <select
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={outletId}
          onChange={(e) => setOutletId(e.target.value)}
          aria-label="Outlet"
        >
          <option value="">All outlets</option>
          {boot.outlets.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Receipt</th>
              <th className="px-4 py-2.5 font-medium">When</th>
              <th className="px-4 py-2.5 font-medium">Customer</th>
              <th className="px-4 py-2.5 font-medium">Paid by</th>
              <th className="px-4 py-2.5 font-medium">Total</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr
                key={s.id}
                className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                onClick={async () =>
                  setOpen(
                    await api<SaleFull>(authFetch, `/api/pos/sales/${s.id}`),
                  )
                }
              >
                <td className="px-4 py-2.5 font-medium">
                  {s.number}
                  <div className="text-xs font-normal text-slate-400">
                    {s.outlet_name}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-slate-600">
                  {new Date(s.created_at).toLocaleString()}
                </td>
                <td className="px-4 py-2.5">
                  {s.customer_name || s.customer_phone || '–'}
                </td>
                <td className="px-4 py-2.5 capitalize text-slate-600">
                  {(s.methods || '').replace(/_/g, ' ')}
                </td>
                <td className="px-4 py-2.5">
                  {money(s.total, s.currency)}
                  {s.refunded_total > 0 && (
                    <div className="text-xs text-red-600">
                      −{money(s.refunded_total, s.currency)}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2.5 capitalize">
                  {s.status.replace('_', ' ')}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-10 text-center text-sm text-slate-400"
                >
                  No sales yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {open && (
        <SaleDialog
          authFetch={authFetch}
          sale={open}
          canRefund={boot.manager_of.includes(open.outlet_id)}
          registerId={registerId}
          onClose={() => setOpen(null)}
          onChanged={async () => {
            setOpen(
              await api<SaleFull>(authFetch, `/api/pos/sales/${open.id}`),
            );
            void load();
          }}
        />
      )}
    </div>
  );
}

function SaleDialog({
  authFetch,
  sale,
  canRefund,
  registerId,
  onClose,
  onChanged,
}: {
  authFetch: AuthFetch;
  sale: SaleFull;
  canRefund: boolean;
  registerId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [refund, setRefund] = useState<Record<string, string>>({});
  const [method, setMethod] = useState('cash');
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const path = new URL(sale.receipt_url, window.location.origin).pathname;
  const refundable = ['completed', 'partially_refunded'].includes(sale.status);
  const value = sale.lines.reduce(
    (a, l) =>
      a + Math.round((l.total * (Number(refund[l.id]) || 0)) / Number(l.qty)),
    0,
  );
  return (
    <Modal title={`Sale ${sale.number}`} onClose={onClose} wide>
      <div className="grid gap-4 md:grid-cols-2">
        <iframe
          title="Receipt"
          src={path}
          className="h-96 w-full rounded-lg border border-slate-200 bg-white"
        />
        <div className="space-y-3">
          {canRefund && refundable ? (
            <>
              <h3 className="text-sm font-semibold text-slate-800">
                Refund items
              </h3>
              {sale.lines.map((l) => {
                const left = Number(l.qty) - Number(l.returned_qty);
                return (
                  <div key={l.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{l.name}</span>
                    <span className="text-xs text-slate-400">
                      {fmtQty(left)} left
                    </span>
                    <input
                      className="w-20 rounded border border-slate-200 px-2 py-1"
                      disabled={left <= 0}
                      value={refund[l.id] || ''}
                      placeholder="0"
                      onChange={(e) =>
                        setRefund({ ...refund, [l.id]: e.target.value })
                      }
                      aria-label={`Refund quantity of ${l.name}`}
                    />
                  </div>
                );
              })}
              <Field id="rf-m" title="Refund as">
                <select
                  id="rf-m"
                  className={input}
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="cash">Cash from the drawer</option>
                  <option value="card">Back to card</option>
                  <option value="wallet">Mobile wallet</option>
                  <option value="bank">Bank transfer</option>
                  <option value="store_credit">Store credit (exchange)</option>
                </select>
              </Field>
              <input
                className={input}
                placeholder="Reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-label="Reason"
              />
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={restock}
                  onChange={(e) => setRestock(e.target.checked)}
                />{' '}
                Put the items back in stock
              </label>
              {error && <Notice kind="error">{error}</Notice>}
              <button
                type="button"
                className={btnPrimary}
                disabled={!value}
                onClick={async () => {
                  setError('');
                  try {
                    await api(
                      authFetch,
                      `/api/pos/sales/${sale.id}/return`,
                      'POST',
                      {
                        lines: Object.entries(refund)
                          .filter(([, q]) => Number(q) > 0)
                          .map(([line_id, q]) => ({ line_id, qty: Number(q) })),
                        refund_method: method,
                        restock,
                        reason,
                        register_id: registerId,
                      },
                    );
                    setRefund({});
                    onChanged();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Refund {money(value, sale.currency)}
              </button>
            </>
          ) : (
            <p className="text-sm text-slate-500">
              {refundable
                ? 'Refunds need a manager.'
                : `This sale is ${sale.status.replace('_', ' ')}.`}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  wallet: 'Mobile wallet',
  bank: 'Bank transfer',
  gift_card: 'Gift card',
  online: 'Paid online',
  store_credit: 'Store credit',
};

interface Report {
  summary: {
    sales: number;
    revenue: number;
    tax: number;
    discounts: number;
    refunds: number;
    cost: number;
    gross_profit: number;
  };
  by_day: { day: string; sales: number; revenue: number }[];
  by_product: { name: string; qty: string; revenue: number; cost: number }[];
  by_category: { category: string; revenue: number }[];
  by_cashier: { cashier_email: string; sales: number; revenue: number }[];
  by_method: { method: string; amount: number }[];
  by_outlet: { outlet: string; sales: number; revenue: number }[];
}

export function ReportsTab({
  authFetch,
  boot,
}: {
  authFetch: AuthFetch;
  boot: Boot;
}) {
  const cur = boot.settings.currency;
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(
    new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10),
  );
  const [to, setTo] = useState(today);
  const [outletId, setOutletId] = useState('');
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const p = new URLSearchParams({
      from: new Date(`${from}T00:00:00`).toISOString(),
      to: new Date(new Date(`${to}T00:00:00`).getTime() + 864e5).toISOString(),
    });
    if (outletId) p.set('outletId', outletId);
    api<Report>(authFetch, `/api/pos/reports?${p}`)
      .then(setR)
      .catch((e) => setError(e.message));
  }, [authFetch, from, to, outletId]);
  const max = Math.max(1, ...(r?.by_day || []).map((d) => Number(d.revenue)));
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          aria-label="From"
        />
        <span className="text-slate-400">–</span>
        <input
          type="date"
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-label="To"
        />
        <select
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={outletId}
          onChange={(e) => setOutletId(e.target.value)}
          aria-label="Outlet"
        >
          <option value="">All outlets</option>
          {boot.outlets.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {r && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ['Sales', String(r.summary.sales)],
              ['Revenue', money(r.summary.revenue - r.summary.refunds, cur)],
              ['Gross profit', money(r.summary.gross_profit, cur)],
              ['Tax collected', money(r.summary.tax, cur)],
              ['Discounts given', money(r.summary.discounts, cur)],
            ].map(([k, v]) => (
              <div
                key={k}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <p className="text-xs text-slate-500">{k}</p>
                <p className="mt-1 text-xl font-semibold text-slate-900">{v}</p>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-800">
              Revenue by day
            </h3>
            <div className="flex h-40 items-end gap-1">
              {r.by_day.map((d) => (
                <div
                  key={d.day}
                  className="group relative flex-1"
                  title={`${d.day}: ${money(d.revenue, cur)} (${d.sales} sales)`}
                >
                  <div
                    className="rounded-t bg-amber-500"
                    style={{ height: `${(Number(d.revenue) / max) * 150}px` }}
                  />
                </div>
              ))}
              {!r.by_day.length && (
                <p className="text-sm text-slate-400">
                  No sales in this period.
                </p>
              )}
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <ReportTable
              title="Top products"
              head={['Product', 'Qty', 'Revenue', 'Profit']}
              rows={r.by_product.map((p) => [
                p.name,
                fmtQty(p.qty),
                money(p.revenue, cur),
                money(Number(p.revenue) - Number(p.cost), cur),
              ])}
            />
            <ReportTable
              title="By category"
              head={['Category', 'Revenue']}
              rows={r.by_category.map((c) => [
                c.category,
                money(c.revenue, cur),
              ])}
            />
            <ReportTable
              title="By payment method"
              head={['Method', 'Amount']}
              rows={r.by_method.map((m) => [
                METHOD_LABEL[m.method] || m.method,
                money(m.amount, cur),
              ])}
            />
            <ReportTable
              title="By cashier"
              head={['Cashier', 'Sales', 'Revenue']}
              rows={r.by_cashier.map((c) => [
                c.cashier_email,
                String(c.sales),
                money(c.revenue, cur),
              ])}
            />
            {boot.outlets.length > 1 && (
              <ReportTable
                title="By outlet"
                head={['Outlet', 'Sales', 'Revenue']}
                rows={r.by_outlet.map((o) => [
                  o.outlet,
                  String(o.sales),
                  money(o.revenue, cur),
                ])}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ReportTable({
  title,
  head,
  rows,
}: {
  title: string;
  head: string[];
  rows: string[][];
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <h3 className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-800">
        {title}
      </h3>
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            {head.map((h, i) => (
              <th
                key={h}
                className={`px-4 py-2 font-medium ${i ? 'text-right' : ''}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              {r.map((c, j) => (
                <td key={j} className={`px-4 py-2 ${j ? 'text-right' : ''}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td
                colSpan={head.length}
                className="px-4 py-4 text-center text-slate-400"
              >
                No data
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  retail: 'Retail shop',
  grocery: 'Supermarket / grocery',
  pharmacy: 'Pharmacy',
  restaurant: 'Restaurant / café',
  mall_unit: 'Mall unit',
  warehouse: 'Warehouse (no selling)',
};

export function SetupTab({
  authFetch,
  boot,
  reloadBoot,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  reloadBoot: () => void;
}) {
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [team, setTeam] = useState<
    { id: string; name: string; email: string }[]
  >([]);
  const [edit, setEdit] = useState<Partial<Outlet> | null>(null);
  const [settings, setSettings] = useState(boot.settings);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const load = useCallback(async () => {
    setOutlets(await api<Outlet[]>(authFetch, '/api/pos/outlets'));
    setTeam(await api(authFetch, '/api/pos/team'));
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);
  const cur = settings.currency;
  return (
    <div className="space-y-6 p-4 sm:p-6">
      <section className="space-y-3">
        <div className="flex items-center">
          <div className="mr-auto">
            <h2 className="text-base font-semibold text-slate-900">Outlets</h2>
            <p className="text-sm text-slate-500">
              Shops, branches or mall units. Each has its own stock, tills,
              staff and receipt.
            </p>
          </div>
          {boot.is_admin && (
            <button
              type="button"
              className={btnPrimary}
              onClick={() =>
                setEdit({ kind: 'retail', tax_inclusive: true, active: true })
              }
            >
              <Plus size={15} /> New outlet
            </button>
          )}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {outlets.map((o) => (
            <div
              key={o.id}
              className="rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-900">
                    {o.name}{' '}
                    <span className="font-mono text-xs text-slate-400">
                      {o.code}
                    </span>
                  </p>
                  <p className="text-sm text-slate-500">
                    {KIND_LABEL[o.kind]}
                    {!o.active && ' · closed'}
                  </p>
                </div>
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() => setEdit(o)}
                >
                  Edit
                </button>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Tills: {o.registers.map((r) => r.name).join(', ')}{' '}
                <button
                  type="button"
                  className="ml-1 font-medium text-amber-700 hover:underline"
                  onClick={async () => {
                    const n = window.prompt(
                      'Till name',
                      `Till ${o.registers.length + 1}`,
                    );
                    if (n) {
                      await api(
                        authFetch,
                        `/api/pos/outlets/${o.id}/registers`,
                        'POST',
                        { name: n },
                      );
                      void load();
                      reloadBoot();
                    }
                  }}
                >
                  + Add till
                </button>
              </p>
              {boot.is_admin && (
                <div className="mt-3 space-y-1">
                  <p className="text-xs font-medium text-slate-600">
                    Staff (leave everyone off to let all staff use every outlet)
                  </p>
                  {team.map((m) => {
                    const s = o.staff.find((x) => x.agent_id === m.id);
                    return (
                      <div
                        key={m.id}
                        className="flex items-center gap-2 text-sm"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {m.name}
                        </span>
                        <select
                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs"
                          value={s?.role || ''}
                          aria-label={`${m.name} in ${o.name}`}
                          onChange={async (e) => {
                            const staff = o.staff.filter(
                              (x) => x.agent_id !== m.id,
                            );
                            if (e.target.value)
                              staff.push({
                                agent_id: m.id,
                                role: e.target.value as 'cashier' | 'manager',
                              });
                            await api(
                              authFetch,
                              `/api/pos/outlets/${o.id}/staff`,
                              'PUT',
                              { staff },
                            );
                            void load();
                            reloadBoot();
                          }}
                        >
                          <option value="">Not here</option>
                          <option value="cashier">Cashier</option>
                          <option value="manager">Manager</option>
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {boot.is_admin && (
        <section className="max-w-2xl space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">
            POS settings
          </h2>
          {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="st-cur" title="Currency (3 letters)">
              <input
                id="st-cur"
                className={input}
                value={settings.currency}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    currency: e.target.value.toLowerCase(),
                  })
                }
              />
            </Field>
            <Field
              id="st-round"
              title="Round cash totals to"
              hint="e.g. 1 = whole rupees, 5 = nearest Rs 5. 0 = no rounding."
            >
              <input
                id="st-round"
                className={input}
                value={toMajor(settings.rounding_step, cur)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    rounding_step: toMinor(e.target.value, cur),
                  })
                }
              />
            </Field>
            <Field
              id="st-scale"
              title="Scale label prefixes"
              hint="Barcodes from your shop scale start with these two digits."
            >
              <input
                id="st-scale"
                className={input}
                value={settings.scale_prefixes}
                onChange={(e) =>
                  setSettings({ ...settings, scale_prefixes: e.target.value })
                }
              />
            </Field>
            <Field id="st-sd" title="Scale item code digits">
              <input
                id="st-sd"
                className={input}
                value={settings.scale_item_digits}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    scale_item_digits: Number(e.target.value),
                  })
                }
              />
            </Field>
            <Field id="st-sm" title="Scale labels contain">
              <select
                id="st-sm"
                className={input}
                value={settings.scale_mode}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    scale_mode: e.target.value as 'weight' | 'price',
                  })
                }
              >
                <option value="weight">Weight (grams)</option>
                <option value="price">Price</option>
              </select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settings.allow_negative_stock}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  allow_negative_stock: e.target.checked,
                })
              }
            />{' '}
            Allow selling when the system shows no stock (batch-tracked items
            are always checked)
          </label>
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              try {
                setSettings(
                  await api(authFetch, '/api/pos/settings', 'PATCH', settings),
                );
                setMsg({ kind: 'ok', text: 'Settings saved.' });
                reloadBoot();
              } catch (e) {
                setMsg({ kind: 'error', text: (e as Error).message });
              }
            }}
          >
            Save settings
          </button>
        </section>
      )}

      {edit && (
        <Modal
          title={edit.id ? 'Edit outlet' : 'New outlet'}
          onClose={() => setEdit(null)}
        >
          <OutletForm
            authFetch={authFetch}
            outlet={edit}
            onDone={() => {
              setEdit(null);
              void load();
              reloadBoot();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function OutletForm({
  authFetch,
  outlet,
  onDone,
}: {
  authFetch: AuthFetch;
  outlet: Partial<Outlet>;
  onDone: () => void;
}) {
  const [o, setO] = useState(outlet);
  const [error, setError] = useState('');
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="o-name" title="Name">
          <input
            id="o-name"
            className={input}
            value={o.name || ''}
            placeholder="Gulberg branch"
            onChange={(e) => setO({ ...o, name: e.target.value })}
          />
        </Field>
        <Field id="o-code" title="Code (for receipt numbers)">
          <input
            id="o-code"
            className={input}
            value={o.code || ''}
            placeholder="GLB"
            onChange={(e) => setO({ ...o, code: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field id="o-kind" title="Type">
          <select
            id="o-kind"
            className={input}
            value={o.kind}
            onChange={(e) => setO({ ...o, kind: e.target.value })}
          >
            {Object.entries(KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field id="o-tax" title="Tax number (NTN / STRN)">
          <input
            id="o-tax"
            className={input}
            value={o.tax_number || ''}
            onChange={(e) => setO({ ...o, tax_number: e.target.value })}
          />
        </Field>
        <Field id="o-phone" title="Phone">
          <input
            id="o-phone"
            className={input}
            value={o.phone || ''}
            onChange={(e) => setO({ ...o, phone: e.target.value })}
          />
        </Field>
        <Field id="o-addr" title="Address">
          <input
            id="o-addr"
            className={input}
            value={o.address || ''}
            onChange={(e) => setO({ ...o, address: e.target.value })}
          />
        </Field>
      </div>
      <Field id="o-head" title="Receipt header">
        <input
          id="o-head"
          className={input}
          value={o.receipt_header || ''}
          onChange={(e) => setO({ ...o, receipt_header: e.target.value })}
        />
      </Field>
      <Field id="o-foot" title="Receipt footer">
        <input
          id="o-foot"
          className={input}
          value={o.receipt_footer || ''}
          placeholder="Thank you for shopping with us! Exchange within 7 days with receipt."
          onChange={(e) => setO({ ...o, receipt_footer: e.target.value })}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={o.tax_inclusive !== false}
          onChange={(e) => setO({ ...o, tax_inclusive: e.target.checked })}
        />{' '}
        Prices include tax
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={o.active !== false}
          onChange={(e) => setO({ ...o, active: e.target.checked })}
        />{' '}
        Open
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <button
        type="button"
        className={btnPrimary}
        onClick={async () => {
          setError('');
          try {
            await api(
              authFetch,
              o.id ? `/api/pos/outlets/${o.id}` : '/api/pos/outlets',
              o.id ? 'PATCH' : 'POST',
              o,
            );
            onDone();
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        Save outlet
      </button>
    </div>
  );
}
