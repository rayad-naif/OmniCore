import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Upload } from 'lucide-react';
import type { AuthFetch, Boot, Product, Variant } from './shared';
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
  parseCsv,
  toMajor,
  toMinor,
} from './shared';

type Draft = Omit<Partial<Product>, 'variants'> & {
  variants: (Partial<Variant> & { priceText?: string; costText?: string })[];
};

const blank = (): Draft => ({
  name: '',
  brand: '',
  unit: 'pcs',
  sold_by_weight: false,
  track_stock: true,
  track_batches: false,
  track_serials: false,
  prescription_required: false,
  generic_name: '',
  tax_rate: 0,
  reorder_level: 0,
  active: true,
  category_id: null,
  scale_code: '',
  warranty_months: 0,
  variants: [{ name: '', sku: '', barcode: '', priceText: '', costText: '' }],
});

function ProductEditor({
  authFetch,
  boot,
  product,
  onClose,
  onSaved,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  product: Product | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const cur = boot.settings.currency;
  const [p, setP] = useState<Draft>(() =>
    product
      ? {
          ...product,
          variants: product.variants.map((v) => ({
            ...v,
            priceText: toMajor(v.price, cur),
            costText: toMajor(v.cost, cur),
          })),
        }
      : blank(),
  );
  const [error, setError] = useState('');
  const set = (x: Partial<Draft>) => setP((d) => ({ ...d, ...x }));
  const setV = (i: number, x: Partial<Draft['variants'][number]>) =>
    setP((d) => ({
      ...d,
      variants: d.variants.map((v, j) => (j === i ? { ...v, ...x } : v)),
    }));
  const save = async () => {
    setError('');
    try {
      const body = {
        ...p,
        variants: p.variants.map((v) => ({
          id: v.id,
          name: v.name,
          sku: v.sku,
          barcode: v.barcode,
          price: toMinor(v.priceText || 0, cur),
          cost: toMinor(v.costText || 0, cur),
        })),
      };
      await api(
        authFetch,
        product ? `/api/pos/products/${product.id}` : '/api/pos/products',
        product ? 'PATCH' : 'POST',
        body,
      );
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title={product ? 'Edit product' : 'New product'}
      onClose={onClose}
      wide
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="p-name" title="Name">
            <input
              id="p-name"
              className={input}
              value={p.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          <Field id="p-cat" title="Category">
            <select
              id="p-cat"
              className={input}
              value={p.category_id || ''}
              onChange={(e) => set({ category_id: e.target.value || null })}
            >
              <option value="">None</option>
              {boot.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="p-brand" title="Brand / company">
            <input
              id="p-brand"
              className={input}
              value={p.brand}
              onChange={(e) => set({ brand: e.target.value })}
            />
          </Field>
          <Field id="p-unit" title="Unit">
            <select
              id="p-unit"
              className={input}
              value={p.unit}
              onChange={(e) => set({ unit: e.target.value })}
            >
              {boot.units.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </Field>
          <Field id="p-tax" title="Tax rate (%)">
            <input
              id="p-tax"
              className={input}
              inputMode="decimal"
              value={p.tax_rate}
              onChange={(e) => set({ tax_rate: e.target.value })}
            />
          </Field>
          <Field id="p-reorder" title="Reorder when stock falls to">
            <input
              id="p-reorder"
              className={input}
              inputMode="decimal"
              value={p.reorder_level}
              onChange={(e) => set({ reorder_level: e.target.value })}
            />
          </Field>
        </div>

        <div className="rounded-lg border border-slate-200">
          <div className="grid grid-cols-[1fr_1fr_1fr_90px_90px_32px] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-500">
            <span>Variant (size, colour…)</span>
            <span>Barcode</span>
            <span>SKU</span>
            <span>Price</span>
            <span>Cost</span>
            <span />
          </div>
          {p.variants.map((v, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_1fr_1fr_90px_90px_32px] gap-2 px-3 py-2"
            >
              <input
                className={input}
                placeholder={i === 0 ? 'Leave empty if none' : 'e.g. Large'}
                value={v.name || ''}
                onChange={(e) => setV(i, { name: e.target.value })}
                aria-label="Variant name"
              />
              <input
                className={input}
                placeholder="Scan here"
                value={v.barcode || ''}
                onChange={(e) => setV(i, { barcode: e.target.value })}
                aria-label="Barcode"
              />
              <input
                className={input}
                value={v.sku || ''}
                onChange={(e) => setV(i, { sku: e.target.value })}
                aria-label="SKU"
              />
              <input
                className={input}
                inputMode="decimal"
                value={v.priceText || ''}
                onChange={(e) => setV(i, { priceText: e.target.value })}
                aria-label="Price"
              />
              <input
                className={input}
                inputMode="decimal"
                value={v.costText || ''}
                onChange={(e) => setV(i, { costText: e.target.value })}
                aria-label="Cost"
              />
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                disabled={p.variants.length === 1}
                aria-label="Remove variant"
                onClick={() =>
                  set({ variants: p.variants.filter((_, j) => j !== i) })
                }
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="px-3 pb-2 text-xs font-medium text-amber-700 hover:underline"
            onClick={() =>
              set({
                variants: [
                  ...p.variants,
                  {
                    name: '',
                    priceText: p.variants[0]?.priceText,
                    costText: p.variants[0]?.costText,
                  },
                ],
              })
            }
          >
            + Add a variant
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={p.track_stock}
              onChange={(e) => set({ track_stock: e.target.checked })}
            />{' '}
            Track stock
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={p.sold_by_weight}
              onChange={(e) =>
                set({
                  sold_by_weight: e.target.checked,
                  unit: e.target.checked && p.unit === 'pcs' ? 'kg' : p.unit,
                })
              }
            />{' '}
            Sold by weight / volume (grocery)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={p.track_batches}
              onChange={(e) =>
                set({
                  track_batches: e.target.checked,
                  track_serials: e.target.checked ? false : p.track_serials,
                })
              }
            />{' '}
            Batches and expiry dates (pharmacy, food)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={p.track_serials}
              onChange={(e) =>
                set({
                  track_serials: e.target.checked,
                  track_batches: e.target.checked ? false : p.track_batches,
                })
              }
            />{' '}
            Serial numbers (electronics)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={p.prescription_required}
              onChange={(e) => set({ prescription_required: e.target.checked })}
            />{' '}
            Prescription only
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={p.active}
              onChange={(e) => set({ active: e.target.checked })}
            />{' '}
            On sale
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {p.sold_by_weight && (
            <Field
              id="p-scale"
              title="Scale item code"
              hint="The PLU your shop scale prints in its barcode labels."
            >
              <input
                id="p-scale"
                className={input}
                value={p.scale_code || ''}
                onChange={(e) => set({ scale_code: e.target.value })}
              />
            </Field>
          )}
          {(p.track_batches || p.prescription_required) && (
            <Field id="p-generic" title="Generic name (salt)">
              <input
                id="p-generic"
                className={input}
                value={p.generic_name}
                onChange={(e) => set({ generic_name: e.target.value })}
              />
            </Field>
          )}
          {p.track_serials && (
            <Field id="p-war" title="Warranty (months)">
              <input
                id="p-war"
                className={input}
                inputMode="numeric"
                value={p.warranty_months || 0}
                onChange={(e) =>
                  set({ warranty_months: Number(e.target.value) })
                }
              />
            </Field>
          )}
        </div>
        {product && (
          <div className="flex flex-wrap gap-2 text-xs text-slate-600">
            {boot.outlets.map((o) => {
              const q = product.variants.reduce(
                (a, v) => a + Number(v.stock?.[o.id] || 0),
                0,
              );
              return (
                <span
                  key={o.id}
                  className="rounded-full bg-slate-100 px-2.5 py-1"
                >
                  {o.name}: {fmtQty(q)} {product.unit}
                </span>
              );
            })}
          </div>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex gap-2">
          <button
            type="button"
            className={btnPrimary}
            onClick={() => void save()}
          >
            Save product
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ImportDialog({
  authFetch,
  boot,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  onClose: () => void;
  onDone: () => void;
}) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [outletId, setOutletId] = useState(boot.outlets[0]?.id || '');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  return (
    <Modal title="Import products from CSV" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          Columns:{' '}
          <code>
            name, category, barcode, sku, price, cost, tax_rate, unit, brand,
            stock
          </code>
          . Products with an existing barcode are updated. Stock sets the
          on-hand quantity in the outlet you choose.
        </p>
        <Field id="imp-outlet" title="Set stock in">
          <select
            id="imp-outlet"
            className={input}
            value={outletId}
            onChange={(e) => setOutletId(e.target.value)}
          >
            <option value="">Don't change stock</option>
            {boot.outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setRows(parseCsv(await f.text()));
          }}
        />
        {rows.length > 0 && <p>{rows.length} rows ready.</p>}
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={!rows.length}
          onClick={async () => {
            try {
              const r = await api<{
                created: number;
                updated: number;
                errors: string[];
              }>(authFetch, '/api/pos/products/import', 'POST', {
                outlet_id: outletId || undefined,
                rows,
              });
              setMsg({
                kind: 'ok',
                text: `${r.created} added, ${r.updated} updated.${r.errors.length ? ` Skipped: ${r.errors.join('; ')}` : ''}`,
              });
              setRows([]);
              onDone();
            } catch (e) {
              setMsg({ kind: 'error', text: (e as Error).message });
            }
          }}
        >
          <Upload size={15} /> Import
        </button>
      </div>
    </Modal>
  );
}

export function ProductsTab({
  authFetch,
  boot,
  canEdit,
  reloadBoot,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  canEdit: boolean;
  reloadBoot: () => void;
}) {
  const cur = boot.settings.currency;
  const [list, setList] = useState<Product[]>([]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [low, setLow] = useState(false);
  const [editing, setEditing] = useState<Product | null | 'new'>(null);
  const [importing, setImporting] = useState(false);
  const [newCat, setNewCat] = useState('');
  const load = useCallback(async () => {
    const p = new URLSearchParams({ all: '1', limit: '500' });
    if (q) p.set('q', q);
    if (cat) p.set('categoryId', cat);
    if (low) p.set('lowStock', '1');
    setList(await api<Product[]>(authFetch, `/api/pos/products?${p}`));
  }, [authFetch, q, cat, low]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${input} max-w-xs`}
          placeholder="Search name, barcode, SKU, generic…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search products"
        />
        <select
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={cat}
          onChange={(e) => setCat(e.target.value)}
          aria-label="Category"
        >
          <option value="">All categories</option>
          {boot.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={low}
            onChange={(e) => setLow(e.target.checked)}
          />{' '}
          Low stock only
        </label>
        {canEdit && (
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              className={btnGhost}
              onClick={() => setImporting(true)}
            >
              <Upload size={15} /> Import CSV
            </button>
            <button
              type="button"
              className={btnPrimary}
              onClick={() => setEditing('new')}
            >
              <Plus size={15} /> New product
            </button>
          </div>
        )}
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-500">Categories:</span>
          {boot.categories.map((c) => (
            <span
              key={c.id}
              className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-700"
            >
              {c.name}
            </span>
          ))}
          <input
            className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
            placeholder="New category"
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            aria-label="New category"
          />
          <button
            type="button"
            className="text-xs font-medium text-amber-700 hover:underline"
            disabled={!newCat.trim()}
            onClick={async () => {
              await api(authFetch, '/api/pos/categories', 'POST', {
                name: newCat,
              });
              setNewCat('');
              reloadBoot();
            }}
          >
            Add
          </button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Product</th>
              <th className="px-4 py-2.5 font-medium">Category</th>
              <th className="px-4 py-2.5 font-medium">Price</th>
              <th className="px-4 py-2.5 font-medium">Stock</th>
              <th className="hidden px-4 py-2.5 font-medium md:table-cell">
                Barcode
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr
                key={p.id}
                className={`border-t border-slate-100 ${canEdit ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                onClick={async () =>
                  canEdit &&
                  setEditing(
                    await api<Product>(authFetch, `/api/pos/products/${p.id}`),
                  )
                }
              >
                <td className="px-4 py-2.5">
                  <div className="font-medium text-slate-900">
                    {p.name}
                    {!p.active && (
                      <span className="ml-1 text-xs text-slate-400">(off)</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    {[
                      p.brand,
                      p.generic_name,
                      p.variants.length > 1 && `${p.variants.length} variants`,
                      p.track_batches && 'batches',
                      p.track_serials && 'serials',
                      p.sold_by_weight && 'by weight',
                      p.prescription_required && 'Rx',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-slate-600">
                  {p.category_name || '–'}
                </td>
                <td className="px-4 py-2.5 text-slate-800">
                  {p.variants[0] ? money(p.variants[0].price, cur) : '–'}
                </td>
                <td
                  className={`px-4 py-2.5 ${p.track_stock && Number(p.stock) <= Number(p.reorder_level) ? 'font-medium text-red-600' : 'text-slate-700'}`}
                >
                  {p.track_stock ? `${fmtQty(p.stock)} ${p.unit}` : '–'}
                </td>
                <td className="hidden px-4 py-2.5 font-mono text-xs text-slate-500 md:table-cell">
                  {p.variants[0]?.barcode || ''}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-400"
                >
                  No products found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {editing && (
        <ProductEditor
          authFetch={authFetch}
          boot={boot}
          product={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {importing && (
        <ImportDialog
          authFetch={authFetch}
          boot={boot}
          onClose={() => setImporting(false)}
          onDone={() => {
            void load();
            reloadBoot();
          }}
        />
      )}
    </div>
  );
}

interface Promo {
  id: string;
  name: string;
  kind: 'percent' | 'amount' | 'buy_x_get_y';
  value: string;
  buy_qty: number;
  get_qty: number;
  scope: 'all' | 'category' | 'product';
  target_ids: string[];
  min_qty: string;
  starts_at: string | null;
  ends_at: string | null;
  active: boolean;
}
export function PromotionsTab({
  authFetch,
  boot,
  canEdit,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  canEdit: boolean;
}) {
  const cur = boot.settings.currency;
  const [list, setList] = useState<Promo[]>([]);
  const [edit, setEdit] = useState<Partial<Promo> | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(
    async () => setList(await api<Promo[]>(authFetch, '/api/pos/promotions')),
    [authFetch],
  );
  useEffect(() => {
    void load();
    void api<Product[]>(authFetch, '/api/pos/products?limit=500')
      .then(setProducts)
      .catch(() => {});
  }, [authFetch, load]);
  const describe = (p: Promo) =>
    p.kind === 'percent'
      ? `${Number(p.value)}% off`
      : p.kind === 'amount'
        ? `${money(Number(p.value), cur)} off each`
        : `Buy ${p.buy_qty} get ${p.get_qty} free`;
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center">
        <div className="mr-auto">
          <h2 className="text-base font-semibold text-slate-900">Promotions</h2>
          <p className="text-sm text-slate-500">
            Applied automatically at the till; the best one per item wins.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() =>
              setEdit({
                kind: 'percent',
                scope: 'all',
                value: '10',
                buy_qty: 2,
                get_qty: 1,
                target_ids: [],
                active: true,
              })
            }
          >
            <Plus size={15} /> New promotion
          </button>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={!canEdit}
            onClick={() => setEdit(p)}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-amber-300"
          >
            <p className="font-medium text-slate-900">
              {p.name}{' '}
              {!p.active && (
                <span className="text-xs text-slate-400">(off)</span>
              )}
            </p>
            <p className="text-sm text-slate-600">
              {describe(p)} ·{' '}
              {p.scope === 'all'
                ? 'everything'
                : `${p.target_ids.length} ${p.scope === 'category' ? 'categories' : 'products'}`}
            </p>
            {(p.starts_at || p.ends_at) && (
              <p className="text-xs text-slate-400">
                {p.starts_at ? new Date(p.starts_at).toLocaleDateString() : '…'}{' '}
                – {p.ends_at ? new Date(p.ends_at).toLocaleDateString() : '…'}
              </p>
            )}
          </button>
        ))}
        {!list.length && (
          <p className="text-sm text-slate-400">No promotions yet.</p>
        )}
      </div>
      {edit && (
        <Modal
          title={edit.id ? 'Edit promotion' : 'New promotion'}
          onClose={() => setEdit(null)}
        >
          <div className="space-y-3">
            <Field id="pr-name" title="Name">
              <input
                id="pr-name"
                className={input}
                value={edit.name || ''}
                placeholder="Weekend 10% off drinks"
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </Field>
            <Field id="pr-kind" title="Type">
              <select
                id="pr-kind"
                className={input}
                value={edit.kind}
                onChange={(e) =>
                  setEdit({ ...edit, kind: e.target.value as Promo['kind'] })
                }
              >
                <option value="percent">Percentage off</option>
                <option value="amount">Amount off each item</option>
                <option value="buy_x_get_y">Buy X get Y free</option>
              </select>
            </Field>
            {edit.kind === 'buy_x_get_y' ? (
              <div className="grid grid-cols-2 gap-3">
                <Field id="pr-buy" title="Buy">
                  <input
                    id="pr-buy"
                    className={input}
                    value={edit.buy_qty}
                    onChange={(e) =>
                      setEdit({ ...edit, buy_qty: Number(e.target.value) })
                    }
                  />
                </Field>
                <Field id="pr-get" title="Get free">
                  <input
                    id="pr-get"
                    className={input}
                    value={edit.get_qty}
                    onChange={(e) =>
                      setEdit({ ...edit, get_qty: Number(e.target.value) })
                    }
                  />
                </Field>
              </div>
            ) : (
              <Field
                id="pr-val"
                title={edit.kind === 'percent' ? 'Percent' : 'Amount off each'}
              >
                <input
                  id="pr-val"
                  className={input}
                  value={
                    edit.kind === 'amount'
                      ? toMajor(Number(edit.value || 0), cur)
                      : edit.value
                  }
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      value:
                        edit.kind === 'amount'
                          ? String(toMinor(e.target.value, cur))
                          : e.target.value,
                    })
                  }
                />
              </Field>
            )}
            <Field id="pr-scope" title="Applies to">
              <select
                id="pr-scope"
                className={input}
                value={edit.scope}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    scope: e.target.value as Promo['scope'],
                    target_ids: [],
                  })
                }
              >
                <option value="all">Everything</option>
                <option value="category">Categories</option>
                <option value="product">Products</option>
              </select>
            </Field>
            {edit.scope !== 'all' && (
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {(edit.scope === 'category'
                  ? boot.categories.map((c) => ({ id: c.id, name: c.name }))
                  : products.map((p) => ({ id: p.id, name: p.name }))
                ).map((x) => (
                  <label
                    key={x.id}
                    className="flex items-center gap-2 text-sm text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={(edit.target_ids || []).includes(x.id)}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          target_ids: e.target.checked
                            ? [...(edit.target_ids || []), x.id]
                            : (edit.target_ids || []).filter((y) => y !== x.id),
                        })
                      }
                    />{' '}
                    {x.name}
                  </label>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field id="pr-start" title="Starts (optional)">
                <input
                  id="pr-start"
                  type="date"
                  className={input}
                  value={edit.starts_at ? edit.starts_at.slice(0, 10) : ''}
                  onChange={(e) =>
                    setEdit({ ...edit, starts_at: e.target.value || null })
                  }
                />
              </Field>
              <Field id="pr-end" title="Ends (optional)">
                <input
                  id="pr-end"
                  type="date"
                  className={input}
                  value={edit.ends_at ? edit.ends_at.slice(0, 10) : ''}
                  onChange={(e) =>
                    setEdit({ ...edit, ends_at: e.target.value || null })
                  }
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={edit.active !== false}
                onChange={(e) => setEdit({ ...edit, active: e.target.checked })}
              />{' '}
              Active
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
                    edit.id
                      ? `/api/pos/promotions/${edit.id}`
                      : '/api/pos/promotions',
                    edit.id ? 'PATCH' : 'POST',
                    edit,
                  );
                  setEdit(null);
                  void load();
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Save
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
