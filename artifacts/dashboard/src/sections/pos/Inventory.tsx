import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { AuthFetch, Boot, Product } from './shared';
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

interface Level {
  variant_id: string;
  name: string;
  variant_name: string;
  sku: string;
  barcode: string | null;
  unit: string;
  reorder_level: string;
  track_batches: boolean;
  track_serials: boolean;
  quantity: string;
  cost: number;
  category_name: string | null;
}
interface Batch {
  id: string;
  name: string;
  variant_name: string;
  batch_no: string;
  expiry_date: string | null;
  quantity: string;
  outlet_name: string;
  expired: boolean;
  variant_id: string;
}
interface LineDraft {
  variant_id: string;
  label: string;
  track_batches: boolean;
  track_serials: boolean;
  qty: string;
  costText: string;
  batch_no: string;
  expiry_date: string;
  serials: string;
}

/** Search box that returns a chosen product variant. */
function VariantPicker({
  authFetch,
  onPick,
}: {
  authFetch: AuthFetch;
  onPick: (p: Product, v: Product['variants'][number]) => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Product[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(
      async () =>
        setHits(
          await api<Product[]>(
            authFetch,
            `/api/pos/products?q=${encodeURIComponent(q.trim())}&limit=15`,
          ),
        ),
      200,
    );
    return () => clearTimeout(t);
  }, [authFetch, q]);
  return (
    <div className="relative">
      <input
        className={input}
        placeholder="Scan or search a product to add"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Find product"
      />
      {hits.length > 0 && (
        <div className="oc-popover absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {hits.flatMap((p) =>
            p.variants.map((v) => (
              <button
                key={v.id}
                type="button"
                className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                onClick={() => {
                  onPick(p, v);
                  setQ('');
                  setHits([]);
                }}
              >
                {p.name}
                {v.name ? ` — ${v.name}` : ''}{' '}
                <span className="text-xs text-slate-400">
                  {v.barcode || v.sku}
                </span>
              </button>
            )),
          )}
        </div>
      )}
    </div>
  );
}

function newLine(
  p: Product,
  v: Product['variants'][number],
  cur: string,
): LineDraft {
  return {
    variant_id: v.id,
    label: v.name ? `${p.name} — ${v.name}` : p.name,
    track_batches: p.track_batches,
    track_serials: p.track_serials,
    qty: '1',
    costText: toMajor(v.cost, cur),
    batch_no: '',
    expiry_date: '',
    serials: '',
  };
}

function LinesEditor({
  lines,
  setLines,
  withCost,
  withBatch,
}: {
  lines: LineDraft[];
  setLines: (l: LineDraft[]) => void;
  withCost?: boolean;
  withBatch?: boolean;
}) {
  const set = (i: number, x: Partial<LineDraft>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...x } : l)));
  return (
    <div className="space-y-2">
      {lines.map((l, i) => (
        <div key={i} className="rounded-lg border border-slate-200 p-2">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">
              {l.label}
            </span>
            <input
              className="w-20 rounded border border-slate-200 px-2 py-1 text-sm"
              value={l.qty}
              onChange={(e) => set(i, { qty: e.target.value })}
              aria-label={`Quantity of ${l.label}`}
            />
            {withCost && (
              <input
                className="w-24 rounded border border-slate-200 px-2 py-1 text-sm"
                placeholder="Unit cost"
                value={l.costText}
                onChange={(e) => set(i, { costText: e.target.value })}
                aria-label={`Cost of ${l.label}`}
              />
            )}
            <button
              type="button"
              className="oc-icon-btn p-1"
              aria-label="Remove"
              onClick={() => setLines(lines.filter((_, j) => j !== i))}
            >
              <Trash2 size={13} />
            </button>
          </div>
          {withBatch && l.track_batches && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <input
                className={input}
                placeholder="Batch / lot number"
                value={l.batch_no}
                onChange={(e) => set(i, { batch_no: e.target.value })}
                aria-label="Batch number"
              />
              <input
                type="date"
                className={input}
                value={l.expiry_date}
                onChange={(e) => set(i, { expiry_date: e.target.value })}
                aria-label="Expiry date"
              />
            </div>
          )}
          {withBatch && l.track_serials && (
            <input
              className={`${input} mt-2`}
              placeholder={`${l.qty} serial numbers, separated by commas`}
              value={l.serials}
              onChange={(e) => set(i, { serials: e.target.value })}
              aria-label="Serial numbers"
            />
          )}
        </div>
      ))}
    </div>
  );
}

const toPayload = (l: LineDraft, cur: string) => ({
  variant_id: l.variant_id,
  qty: Number(l.qty),
  unit_cost: toMinor(l.costText, cur),
  batch_no: l.batch_no,
  expiry_date: l.expiry_date,
  serials: l.serials,
});

export function StockTab({
  authFetch,
  boot,
  canEdit,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  canEdit: boolean;
}) {
  const cur = boot.settings.currency;
  const [outletId, setOutletId] = useState(boot.outlets[0]?.id || '');
  const [q, setQ] = useState('');
  const [low, setLow] = useState(false);
  const [levels, setLevels] = useState<Level[]>([]);
  const [value, setValue] = useState<{
    at_cost: number;
    at_price: number;
  } | null>(null);
  const [mode, setMode] = useState<null | 'receive' | 'transfer'>(null);
  const [adjusting, setAdjusting] = useState<Level | null>(null);
  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (outletId) p.set('outletId', outletId);
    if (q) p.set('q', q);
    if (low) p.set('low', '1');
    setLevels(await api<Level[]>(authFetch, `/api/pos/stock?${p}`));
    if (canEdit)
      setValue(
        (await api(
          authFetch,
          `/api/pos/stock/value?outletId=${outletId}`,
        ).catch(() => null)) as { at_cost: number; at_price: number } | null,
      );
  }, [authFetch, outletId, q, low, canEdit]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={outletId}
          onChange={(e) => setOutletId(e.target.value)}
          aria-label="Outlet"
        >
          {boot.outlets.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <input
          className={`${input} max-w-xs`}
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search stock"
        />
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={low}
            onChange={(e) => setLow(e.target.checked)}
          />{' '}
          Low stock
        </label>
        {canEdit && (
          <div className="ml-auto flex gap-2">
            {boot.outlets.length > 1 && (
              <button
                type="button"
                className={btnGhost}
                onClick={() => setMode('transfer')}
              >
                Transfer
              </button>
            )}
            <button
              type="button"
              className={btnPrimary}
              onClick={() => setMode('receive')}
            >
              <Plus size={15} /> Receive stock
            </button>
          </div>
        )}
      </div>
      {value && (
        <p className="text-sm text-slate-600">
          Stock value: <strong>{money(value.at_cost, cur)}</strong> at cost ·{' '}
          {money(value.at_price, cur)} at selling price
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Product</th>
              <th className="px-4 py-2.5 font-medium">On hand</th>
              <th className="px-4 py-2.5 font-medium">Reorder at</th>
              <th className="hidden px-4 py-2.5 font-medium sm:table-cell">
                Category
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {levels.map((l) => (
              <tr key={l.variant_id} className="border-t border-slate-100">
                <td className="px-4 py-2.5">
                  <div className="font-medium text-slate-900">
                    {l.name}
                    {l.variant_name ? ` — ${l.variant_name}` : ''}
                  </div>
                  <div className="font-mono text-xs text-slate-400">
                    {l.barcode || l.sku}
                  </div>
                </td>
                <td
                  className={`px-4 py-2.5 ${Number(l.quantity) <= Number(l.reorder_level) ? 'font-semibold text-red-600' : 'text-slate-800'}`}
                >
                  {fmtQty(l.quantity)} {l.unit}
                </td>
                <td className="px-4 py-2.5 text-slate-500">
                  {fmtQty(l.reorder_level)}
                </td>
                <td className="hidden px-4 py-2.5 text-slate-500 sm:table-cell">
                  {l.category_name || '–'}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {canEdit && !l.track_serials && (
                    <button
                      type="button"
                      className="text-xs font-medium text-amber-700 hover:underline"
                      onClick={() => setAdjusting(l)}
                    >
                      Adjust
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!levels.length && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-400"
                >
                  Nothing here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {mode && (
        <MoveDialog
          authFetch={authFetch}
          boot={boot}
          mode={mode}
          outletId={outletId}
          onClose={() => setMode(null)}
          onDone={() => {
            setMode(null);
            void load();
          }}
        />
      )}
      {adjusting && (
        <AdjustDialog
          authFetch={authFetch}
          level={adjusting}
          outletId={outletId}
          onClose={() => setAdjusting(null)}
          onDone={() => {
            setAdjusting(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function MoveDialog({
  authFetch,
  boot,
  mode,
  outletId,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  mode: 'receive' | 'transfer';
  outletId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const cur = boot.settings.currency;
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [to, setTo] = useState(
    boot.outlets.find((o) => o.id !== outletId)?.id || '',
  );
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const submit = async () => {
    setError('');
    try {
      if (mode === 'receive')
        await api(authFetch, '/api/pos/stock/receive', 'POST', {
          outlet_id: outletId,
          note,
          lines: lines.map((l) => toPayload(l, cur)),
        });
      else
        await api(authFetch, '/api/pos/stock/transfer', 'POST', {
          from_outlet_id: outletId,
          to_outlet_id: to,
          notes: note,
          lines: lines.map((l) => ({
            variant_id: l.variant_id,
            qty: Number(l.qty),
          })),
        });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title={
        mode === 'receive'
          ? `Receive stock into ${boot.outlets.find((o) => o.id === outletId)?.name}`
          : 'Transfer stock'
      }
      onClose={onClose}
      wide
    >
      <div className="space-y-3">
        {mode === 'transfer' && (
          <Field id="tr-to" title="To outlet">
            <select
              id="tr-to"
              className={input}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            >
              {boot.outlets
                .filter((o) => o.id !== outletId)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <VariantPicker
          authFetch={authFetch}
          onPick={(p, v) => setLines([...lines, newLine(p, v, cur)])}
        />
        <LinesEditor
          lines={lines}
          setLines={setLines}
          withCost={mode === 'receive'}
          withBatch={mode === 'receive'}
        />
        <Field id="mv-note" title="Note">
          <input
            id="mv-note"
            className={input}
            value={note}
            placeholder={mode === 'receive' ? 'Supplier invoice no.' : ''}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={!lines.length}
          onClick={() => void submit()}
        >
          {mode === 'receive' ? 'Receive' : 'Transfer'}
        </button>
      </div>
    </Modal>
  );
}

function AdjustDialog({
  authFetch,
  level,
  outletId,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  level: Level;
  outletId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [mode, setMode] = useState<'set' | 'add'>('set');
  const [qty, setQty] = useState(String(Number(level.quantity)));
  const [note, setNote] = useState('');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (level.track_batches)
      void api<Batch[]>(
        authFetch,
        `/api/pos/stock/batches?variantId=${level.variant_id}&outletId=${outletId}`,
      ).then((b) => {
        setBatches(b);
        setBatchId(b[0]?.id || '');
        setQty(b[0] ? String(Number(b[0].quantity)) : '0');
      });
  }, [authFetch, level, outletId]);
  return (
    <Modal title={`Adjust ${level.name}`} onClose={onClose}>
      <div className="space-y-3">
        {level.track_batches && (
          <Field id="adj-batch" title="Batch">
            <select
              id="adj-batch"
              className={input}
              value={batchId}
              onChange={(e) => {
                setBatchId(e.target.value);
                const b = batches.find((x) => x.id === e.target.value);
                if (b && mode === 'set') setQty(String(Number(b.quantity)));
              }}
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batch_no} · exp {b.expiry_date || '–'} ·{' '}
                  {fmtQty(b.quantity)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            className={mode === 'set' ? btnPrimary : btnGhost}
            onClick={() => setMode('set')}
          >
            Count (set to)
          </button>
          <button
            type="button"
            className={mode === 'add' ? btnPrimary : btnGhost}
            onClick={() => {
              setMode('add');
              setQty('');
            }}
          >
            Add / remove
          </button>
        </div>
        <Field
          id="adj-qty"
          title={
            mode === 'set'
              ? 'Quantity counted'
              : 'Change (use − to remove, e.g. −2 damaged)'
          }
        >
          <input
            id="adj-qty"
            className={input}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </Field>
        <Field id="adj-note" title="Reason">
          <input
            id="adj-note"
            className={input}
            value={note}
            placeholder="Damaged, expired, stock count…"
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          onClick={async () => {
            setError('');
            try {
              await api(authFetch, '/api/pos/stock/adjust', 'POST', {
                outlet_id: outletId,
                variant_id: level.variant_id,
                batch_id: batchId || undefined,
                mode,
                qty: Number(qty.replace('−', '-')),
                note,
              });
              onDone();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

export function ExpiryTab({
  authFetch,
  boot,
}: {
  authFetch: AuthFetch;
  boot: Boot;
}) {
  const [days, setDays] = useState('90');
  const [outletId, setOutletId] = useState('');
  const [list, setList] = useState<Batch[]>([]);
  useEffect(() => {
    const p = new URLSearchParams({ expiringDays: days });
    if (outletId) p.set('outletId', outletId);
    void api<Batch[]>(authFetch, `/api/pos/stock/batches?${p}`).then(setList);
  }, [authFetch, days, outletId]);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold text-slate-900">
          Expiring batches
        </h2>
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
        <select
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          aria-label="Within"
        >
          {[
            ['0', 'Already expired'],
            ['30', 'Within 30 days'],
            ['90', 'Within 90 days'],
            ['180', 'Within 6 months'],
          ].map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Product</th>
              <th className="px-4 py-2.5 font-medium">Batch</th>
              <th className="px-4 py-2.5 font-medium">Expires</th>
              <th className="px-4 py-2.5 font-medium">Quantity</th>
              <th className="px-4 py-2.5 font-medium">Outlet</th>
            </tr>
          </thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id} className="border-t border-slate-100">
                <td className="px-4 py-2.5 font-medium text-slate-900">
                  {b.name}
                  {b.variant_name ? ` — ${b.variant_name}` : ''}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs">{b.batch_no}</td>
                <td
                  className={`px-4 py-2.5 ${b.expired ? 'font-semibold text-red-600' : 'text-amber-700'}`}
                >
                  {b.expiry_date
                    ? new Date(b.expiry_date).toLocaleDateString()
                    : '–'}
                  {b.expired && ' (expired)'}
                </td>
                <td className="px-4 py-2.5">{fmtQty(b.quantity)}</td>
                <td className="px-4 py-2.5 text-slate-500">{b.outlet_name}</td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-400"
                >
                  Nothing expiring in this window.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface Supplier {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  tax_number: string;
  notes: string;
}
interface Po {
  id: string;
  number: string;
  status: string;
  supplier_name: string | null;
  outlet_name: string;
  total: string;
  created_at: string;
}
interface PoFull {
  id: string;
  number: string;
  status: string;
  supplier_id: string | null;
  outlet_id: string;
  notes: string;
  lines: {
    id: string;
    variant_id: string;
    name: string;
    variant_name: string;
    qty_ordered: string;
    qty_received: string;
    unit_cost: number;
    track_batches: boolean;
    track_serials: boolean;
  }[];
}

export function PurchasingTab({
  authFetch,
  boot,
}: {
  authFetch: AuthFetch;
  boot: Boot;
}) {
  const cur = boot.settings.currency;
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [pos, setPos] = useState<Po[]>([]);
  const [supplier, setSupplier] = useState<Partial<Supplier> | null>(null);
  const [newPo, setNewPo] = useState(false);
  const [open, setOpen] = useState<PoFull | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setSuppliers(await api<Supplier[]>(authFetch, '/api/pos/suppliers'));
    setPos(await api<Po[]>(authFetch, '/api/pos/purchase-orders'));
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-3">
        <div className="flex items-center">
          <h2 className="mr-auto text-base font-semibold text-slate-900">
            Purchase orders
          </h2>
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setNewPo(true)}
          >
            <Plus size={15} /> New order
          </button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Order</th>
                <th className="px-4 py-2.5 font-medium">Supplier</th>
                <th className="px-4 py-2.5 font-medium">Outlet</th>
                <th className="px-4 py-2.5 font-medium">Total</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {pos.map((p) => (
                <tr
                  key={p.id}
                  className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                  onClick={async () =>
                    setOpen(
                      await api<PoFull>(
                        authFetch,
                        `/api/pos/purchase-orders/${p.id}`,
                      ),
                    )
                  }
                >
                  <td className="px-4 py-2.5 font-medium">{p.number}</td>
                  <td className="px-4 py-2.5">{p.supplier_name || '–'}</td>
                  <td className="px-4 py-2.5 text-slate-500">
                    {p.outlet_name}
                  </td>
                  <td className="px-4 py-2.5">{money(Number(p.total), cur)}</td>
                  <td className="px-4 py-2.5 capitalize">{p.status}</td>
                </tr>
              ))}
              {!pos.length && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-10 text-center text-sm text-slate-400"
                  >
                    No purchase orders yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="space-y-3">
        <div className="flex items-center">
          <h2 className="mr-auto text-base font-semibold text-slate-900">
            Suppliers
          </h2>
          <button
            type="button"
            className={btnGhost}
            onClick={() => setSupplier({})}
          >
            <Plus size={15} /> Add
          </button>
        </div>
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {suppliers.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="w-full px-4 py-2.5 text-left hover:bg-slate-50"
                onClick={() => setSupplier(s)}
              >
                <p className="text-sm font-medium text-slate-900">{s.name}</p>
                <p className="text-xs text-slate-500">
                  {[s.contact, s.phone].filter(Boolean).join(' · ')}
                </p>
              </button>
            </li>
          ))}
          {!suppliers.length && (
            <li className="px-4 py-6 text-center text-sm text-slate-400">
              No suppliers yet.
            </li>
          )}
        </ul>
      </div>
      {supplier && (
        <Modal
          title={supplier.id ? 'Edit supplier' : 'New supplier'}
          onClose={() => setSupplier(null)}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                'name',
                'contact',
                'phone',
                'email',
                'tax_number',
                'address',
              ] as const
            ).map((k) => (
              <Field
                key={k}
                id={`s-${k}`}
                title={
                  {
                    name: 'Name',
                    contact: 'Contact person',
                    phone: 'Phone',
                    email: 'Email',
                    tax_number: 'Tax number (NTN / STRN)',
                    address: 'Address',
                  }[k]
                }
              >
                <input
                  id={`s-${k}`}
                  className={input}
                  value={supplier[k] || ''}
                  onChange={(e) =>
                    setSupplier({ ...supplier, [k]: e.target.value })
                  }
                />
              </Field>
            ))}
          </div>
          {error && (
            <div className="mt-3">
              <Notice kind="error">{error}</Notice>
            </div>
          )}
          <button
            type="button"
            className={`${btnPrimary} mt-3`}
            onClick={async () => {
              setError('');
              try {
                await api(
                  authFetch,
                  supplier.id
                    ? `/api/pos/suppliers/${supplier.id}`
                    : '/api/pos/suppliers',
                  supplier.id ? 'PATCH' : 'POST',
                  supplier,
                );
                setSupplier(null);
                void load();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Save
          </button>
        </Modal>
      )}
      {newPo && (
        <NewPoDialog
          authFetch={authFetch}
          boot={boot}
          suppliers={suppliers}
          onClose={() => setNewPo(false)}
          onDone={() => {
            setNewPo(false);
            void load();
          }}
        />
      )}
      {open && (
        <PoDialog
          authFetch={authFetch}
          boot={boot}
          po={open}
          onClose={() => setOpen(null)}
          onChanged={async () => {
            setOpen(
              await api<PoFull>(
                authFetch,
                `/api/pos/purchase-orders/${open.id}`,
              ),
            );
            void load();
          }}
        />
      )}
    </div>
  );
}

function NewPoDialog({
  authFetch,
  boot,
  suppliers,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  suppliers: Supplier[];
  onClose: () => void;
  onDone: () => void;
}) {
  const cur = boot.settings.currency;
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [outletId, setOutletId] = useState(boot.outlets[0]?.id || '');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [error, setError] = useState('');
  return (
    <Modal title="New purchase order" onClose={onClose} wide>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="po-sup" title="Supplier">
            <select
              id="po-sup"
              className={input}
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">None</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="po-out" title="Deliver to">
            <select
              id="po-out"
              className={input}
              value={outletId}
              onChange={(e) => setOutletId(e.target.value)}
            >
              {boot.outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <VariantPicker
          authFetch={authFetch}
          onPick={(p, v) => setLines([...lines, newLine(p, v, cur)])}
        />
        <LinesEditor lines={lines} setLines={setLines} withCost />
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={!lines.length}
          onClick={async () => {
            try {
              await api(authFetch, '/api/pos/purchase-orders', 'POST', {
                supplier_id: supplierId || null,
                outlet_id: outletId,
                lines: lines.map((l) => ({
                  variant_id: l.variant_id,
                  qty_ordered: Number(l.qty),
                  unit_cost: toMinor(l.costText, cur),
                })),
              });
              onDone();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Save as draft
        </button>
      </div>
    </Modal>
  );
}

function PoDialog({
  authFetch,
  boot,
  po,
  onClose,
  onChanged,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  po: PoFull;
  onClose: () => void;
  onChanged: () => void;
}) {
  const cur = boot.settings.currency;
  const [recv, setRecv] = useState<
    Record<
      string,
      { qty: string; batch_no: string; expiry_date: string; serials: string }
    >
  >({});
  const [error, setError] = useState('');
  const act = async (path: string, body?: object) => {
    setError('');
    try {
      await api(
        authFetch,
        `/api/pos/purchase-orders/${po.id}/${path}`,
        'POST',
        body || {},
      );
      setRecv({});
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const open = ['draft', 'ordered', 'partial'].includes(po.status);
  return (
    <Modal title={`${po.number} · ${po.status}`} onClose={onClose} wide>
      <div className="space-y-3">
        {po.lines.map((l) => {
          const left = Number(l.qty_ordered) - Number(l.qty_received);
          const r = recv[l.id] || {
            qty: '',
            batch_no: '',
            expiry_date: '',
            serials: '',
          };
          const set = (x: Partial<typeof r>) =>
            setRecv({ ...recv, [l.id]: { ...r, ...x } });
          return (
            <div key={l.id} className="rounded-lg border border-slate-200 p-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 font-medium text-slate-900">
                  {l.name}
                  {l.variant_name ? ` — ${l.variant_name}` : ''}
                </span>
                <span className="text-slate-500">
                  {fmtQty(l.qty_received)} / {fmtQty(l.qty_ordered)} received ·{' '}
                  {money(l.unit_cost, cur)} each
                </span>
              </div>
              {open && left > 0 && (
                <div className="mt-2 grid gap-2 sm:grid-cols-4">
                  <input
                    className={input}
                    placeholder={`Receive (max ${fmtQty(left)})`}
                    value={r.qty}
                    onChange={(e) => set({ qty: e.target.value })}
                    aria-label="Quantity received"
                  />
                  {l.track_batches && (
                    <input
                      className={input}
                      placeholder="Batch no."
                      value={r.batch_no}
                      onChange={(e) => set({ batch_no: e.target.value })}
                      aria-label="Batch number"
                    />
                  )}
                  {l.track_batches && (
                    <input
                      type="date"
                      className={input}
                      value={r.expiry_date}
                      onChange={(e) => set({ expiry_date: e.target.value })}
                      aria-label="Expiry"
                    />
                  )}
                  {l.track_serials && (
                    <input
                      className={`${input} sm:col-span-3`}
                      placeholder="Serial numbers"
                      value={r.serials}
                      onChange={(e) => set({ serials: e.target.value })}
                      aria-label="Serials"
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          {po.status === 'draft' && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => void act('order')}
            >
              Mark as ordered
            </button>
          )}
          {open && (
            <button
              type="button"
              className={btnPrimary}
              disabled={!Object.values(recv).some((r) => Number(r.qty) > 0)}
              onClick={() =>
                void act('receive', {
                  lines: Object.entries(recv).map(([line_id, r]) => ({
                    line_id,
                    ...r,
                    qty: Number(r.qty),
                  })),
                })
              }
            >
              Receive items
            </button>
          )}
          {['draft', 'ordered'].includes(po.status) && (
            <button
              type="button"
              className={btnGhost}
              onClick={() =>
                window.confirm('Cancel this order?') && void act('cancel')
              }
            >
              Cancel order
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
