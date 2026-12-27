import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import {
  Banknote,
  CreditCard,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  ScanBarcode,
  Share2,
  Smartphone,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type { AuthFetch, Boot, Outlet, Product } from './shared';
import {
  api,
  btnDanger,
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

export interface CartLine {
  key: string;
  variant_id: string;
  product_id: string;
  name: string;
  unit: string;
  sold_by_weight: boolean;
  track_serials: boolean;
  prescription_required: boolean;
  qty: number;
  price: number; // list price (minor)
  override?: number; // manager price (minor)
  discount: number; // line discount (minor)
  serials: string[];
}
interface Quote {
  lines: {
    total: number;
    tax: number;
    discount: number;
    cart_discount: number;
    promo_name: string | null;
  }[];
  subtotal: number;
  discount: number;
  tax: number;
  rounding: number;
  total: number;
}
interface Shift {
  shift: {
    id: string;
    opened_at: string;
    opening_float: number;
    opened_by: string;
  };
  sales: { sales: number; total: number };
  by_method: { method: string; amount: number }[];
  expected_cash: number;
}
type Tender = {
  method: 'cash' | 'card' | 'wallet' | 'bank' | 'gift_card' | 'online';
  amount: string;
  reference: string;
  gift_card_code: string;
};
interface Sale {
  id: string;
  number: string;
  status: string;
  total: number;
  change_due: number;
  currency: string;
  receipt_url: string;
  pay_url?: string | null;
  customer_phone: string;
}

/** Merges a scanned item into the cart (adds to the same line unless it is weighed or serial-numbered). */
export function addToCart(
  cart: CartLine[],
  item: Omit<CartLine, 'key' | 'qty' | 'discount' | 'serials'>,
  qty = 1,
): CartLine[] {
  const same = cart.findIndex(
    (l) =>
      l.variant_id === item.variant_id &&
      !l.sold_by_weight &&
      !l.track_serials &&
      l.override === undefined,
  );
  if (same >= 0 && !item.sold_by_weight && !item.track_serials)
    return cart.map((l, i) => (i === same ? { ...l, qty: l.qty + qty } : l));
  return [
    ...cart,
    {
      ...item,
      key: `${item.variant_id}-${Date.now()}-${Math.random()}`,
      qty,
      discount: 0,
      serials: [],
    },
  ];
}

const METHODS: { key: Tender['method']; label: string; icon: ReactNode }[] = [
  { key: 'cash', label: 'Cash', icon: <Banknote size={15} /> },
  { key: 'card', label: 'Card', icon: <CreditCard size={15} /> },
  {
    key: 'wallet',
    label: 'JazzCash / Easypaisa',
    icon: <Smartphone size={15} />,
  },
  { key: 'bank', label: 'Bank / Raast', icon: <Wallet size={15} /> },
  { key: 'gift_card', label: 'Gift card', icon: <CreditCard size={15} /> },
  { key: 'online', label: 'Pay online (QR)', icon: <ScanBarcode size={15} /> },
];

function QR({ text }: { text: string }) {
  const svg = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  }, [text]);
  return (
    <div
      className="mx-auto w-56 rounded-lg bg-white p-2"
      aria-label="Payment QR code"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function Terminal({
  authFetch,
  boot,
  outlet,
  registerId,
  setRegisterId,
}: {
  authFetch: AuthFetch;
  boot: Boot;
  outlet: Outlet;
  registerId: string;
  setRegisterId: (id: string) => void;
}) {
  const cur = boot.settings.currency;
  const isManager = boot.manager_of.includes(outlet.id);
  const [shift, setShift] = useState<Shift | null | undefined>(undefined);
  const [products, setProducts] = useState<Product[]>([]);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState({ name: '', phone: '' });
  const [cartPct, setCartPct] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [paying, setPaying] = useState(false);
  const [sale, setSale] = useState<Sale | null>(null);
  const [heldOpen, setHeldOpen] = useState(false);
  const [shiftMenu, setShiftMenu] = useState<null | 'open' | 'manage'>(null);
  const [heldId, setHeldId] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const loadShift = useCallback(async () => {
    if (!registerId) return setShift(null);
    try {
      setShift(
        await api<Shift | null>(
          authFetch,
          `/api/pos/shifts/current?registerId=${registerId}`,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }, [authFetch, registerId]);
  useEffect(() => {
    void loadShift();
  }, [loadShift]);

  useEffect(() => {
    const q = new URLSearchParams({ outletId: outlet.id, limit: '120' });
    if (category) q.set('categoryId', category);
    if (search.trim().length >= 2 && !/^\d{6,}$/.test(search.trim()))
      q.set('q', search.trim());
    const t = setTimeout(async () => {
      try {
        setProducts(await api<Product[]>(authFetch, `/api/pos/products?${q}`));
      } catch {
        /* the grid is a convenience */
      }
    }, 200);
    return () => clearTimeout(t);
  }, [authFetch, outlet.id, category, search]);

  // Price the cart on the server whenever it changes.
  const body = useMemo(
    () => ({
      outlet_id: outlet.id,
      register_id: registerId,
      lines: cart.map((l) => ({
        variant_id: l.variant_id,
        qty: l.qty,
        discount: l.discount,
        price: l.override,
        serials: l.serials,
      })),
      cart_discount_percent: Number(cartPct) || 0,
      customer,
    }),
    [cart, cartPct, customer, outlet.id, registerId],
  );
  useEffect(() => {
    if (!cart.length) return setQuote(null);
    const t = setTimeout(async () => {
      try {
        setQuote(await api<Quote>(authFetch, '/api/pos/quote', 'POST', body));
        setError('');
      } catch (e) {
        setError((e as Error).message);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [authFetch, body, cart.length]);

  const addProduct = (p: Product, v = p.variants[0], qty?: number) => {
    if (!v) return;
    let q = qty;
    if (q === undefined && p.sold_by_weight) {
      const w = window.prompt(`Weight of ${p.name} (${p.unit})`, '1');
      if (!w) return;
      q = Number(w);
      if (!(q > 0)) return;
    }
    setCart((c) =>
      addToCart(
        c,
        {
          variant_id: v.id,
          product_id: p.id,
          name: v.name ? `${p.name} — ${v.name}` : p.name,
          unit: p.unit,
          sold_by_weight: p.sold_by_weight,
          track_serials: p.track_serials,
          prescription_required: p.prescription_required,
          price: Number(v.price),
        },
        q ?? 1,
      ),
    );
    setFlash(`Added ${p.name}`);
  };

  const scan = async (code: string) => {
    const c = code.trim();
    if (!c) return;
    const r = await authFetch(`/api/pos/lookup?code=${encodeURIComponent(c)}`);
    if (!r.ok) {
      if (!/^\d+$/.test(c)) return; // a word: leave it as a search
      setError(`No product with barcode ${c}`);
      return;
    }
    const hit = await r.json();
    const it = hit.item;
    setCart((cc) =>
      addToCart(
        cc,
        {
          variant_id: it.variant_id,
          product_id: it.product_id,
          name: it.variant_name ? `${it.name} — ${it.variant_name}` : it.name,
          unit: it.unit,
          sold_by_weight: it.sold_by_weight,
          track_serials: it.track_serials,
          prescription_required: it.prescription_required,
          price: Number(it.price),
          ...(hit.price_override != null
            ? { override: hit.price_override }
            : {}),
        },
        hit.qty ?? 1,
      ),
    );
    setSearch('');
    setError('');
    setFlash(
      `Added ${it.name}${hit.qty ? ` (${fmtQty(hit.qty)} ${it.unit})` : ''}`,
    );
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        scanRef.current?.focus();
      }
      if (e.key === 'F9' && cart.length && shift) {
        e.preventDefault();
        setPaying(true);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [cart.length, shift]);

  const setLine = (key: string, patch: Partial<CartLine>) =>
    setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const reset = () => {
    setCart([]);
    setCustomer({ name: '', phone: '' });
    setCartPct('');
    setHeldId(null);
    setQuote(null);
    setError('');
    scanRef.current?.focus();
  };

  const hold = async () => {
    try {
      await api(authFetch, '/api/pos/hold', 'POST', {
        ...body,
        label: customer.name || undefined,
        lines: cart.map((l) => ({ ...l })),
      });
      if (heldId)
        await authFetch(`/api/pos/held/${heldId}`, { method: 'DELETE' });
      reset();
      setFlash('Cart held. Open "Held carts" to resume it.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const registers = outlet.registers;

  if (shift === undefined)
    return <p className="p-6 text-sm text-slate-500">Loading till…</p>;

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      {/* Left: products */}
      <div className="flex min-h-0 flex-1 flex-col border-slate-200 lg:border-r">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2">
          <select
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm"
            value={registerId}
            onChange={(e) => setRegisterId(e.target.value)}
            aria-label="Till"
          >
            {registers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {shift ? (
            <button
              type="button"
              className={btnGhost}
              onClick={() => setShiftMenu('manage')}
            >
              Shift open · {shift.sales.sales} sales ·{' '}
              {money(shift.sales.total, cur)}
            </button>
          ) : (
            <button
              type="button"
              className={btnPrimary}
              onClick={() => setShiftMenu('open')}
            >
              Open shift
            </button>
          )}
          <button
            type="button"
            className={`${btnGhost} ml-auto`}
            onClick={() => setHeldOpen(true)}
          >
            <PauseCircle size={15} /> Held carts
          </button>
        </div>
        <div className="border-b border-slate-200 bg-white px-4 py-3">
          <div className="relative">
            <ScanBarcode
              size={18}
              className="absolute left-3 top-2.5 text-slate-400"
            />
            <input
              ref={scanRef}
              autoFocus
              className={`${input} pl-10 text-base`}
              placeholder="Scan a barcode or search products (F2)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void scan(search);
                }
              }}
              aria-label="Scan or search"
            />
          </div>
          {flash && <p className="mt-1 text-xs text-emerald-700">{flash}</p>}
          <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setCategory('')}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${!category ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
            >
              All
            </button>
            {boot.categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${category === c.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
        <div className="grid flex-1 grid-cols-2 content-start gap-2 overflow-y-auto p-3 sm:grid-cols-3 xl:grid-cols-4">
          {products.flatMap((p) =>
            p.variants.map((v) => (
              <button
                key={v.id}
                type="button"
                disabled={!shift}
                onClick={() => addProduct(p, v)}
                className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-amber-400 disabled:opacity-50"
              >
                <span className="line-clamp-2 text-sm font-medium text-slate-900">
                  {p.name}
                  {v.name ? ` — ${v.name}` : ''}
                </span>
                <span className="mt-1 text-sm text-slate-700">
                  {money(v.price, cur)}
                  {p.sold_by_weight ? ` / ${p.unit}` : ''}
                </span>
                {p.track_stock && (
                  <span
                    className={`mt-1 text-xs ${Number(p.stock) <= Number(p.reorder_level) ? 'text-red-600' : 'text-slate-400'}`}
                  >
                    {fmtQty(p.stock)} {p.unit} in stock
                  </span>
                )}
                {p.prescription_required && (
                  <span className="mt-1 text-[11px] font-medium text-amber-700">
                    Prescription
                  </span>
                )}
              </button>
            )),
          )}
          {!products.length && (
            <p className="col-span-full p-6 text-center text-sm text-slate-400">
              No products. Add them under Products.
            </p>
          )}
        </div>
      </div>

      {/* Right: cart */}
      <div className="flex min-h-0 w-full flex-col bg-white lg:w-[420px]">
        <div className="flex-1 overflow-y-auto">
          {!shift && (
            <div className="p-4">
              <Notice kind="info">
                Open a shift to start selling on this till.
              </Notice>
            </div>
          )}
          {cart.map((l, i) => {
            const q = quote?.lines[i];
            return (
              <div key={l.key} className="border-b border-slate-100 px-4 py-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">
                      {l.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {money(l.override ?? l.price, cur)}
                      {l.sold_by_weight ? ` / ${l.unit}` : ''}
                      {q?.promo_name && (
                        <span className="ml-1 font-medium text-emerald-700">
                          · {q.promo_name}
                        </span>
                      )}
                      {l.prescription_required && (
                        <span className="ml-1 font-medium text-amber-700">
                          · Rx
                        </span>
                      )}
                    </p>
                  </div>
                  <span className="text-sm font-semibold text-slate-900">
                    {q ? money(q.total, cur) : ''}
                  </span>
                  <button
                    type="button"
                    className="oc-icon-btn p-1"
                    aria-label={`Remove ${l.name}`}
                    onClick={() =>
                      setCart((c) => c.filter((x) => x.key !== l.key))
                    }
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {l.sold_by_weight ? (
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      className="w-24 rounded border border-slate-200 px-2 py-1 text-sm"
                      value={l.qty}
                      onChange={(e) =>
                        setLine(l.key, { qty: Number(e.target.value) })
                      }
                      aria-label={`Weight of ${l.name}`}
                    />
                  ) : (
                    <div className="flex items-center rounded-lg border border-slate-200">
                      <button
                        type="button"
                        className="px-2 py-1"
                        aria-label="One less"
                        onClick={() =>
                          setLine(l.key, {
                            qty: Math.max(1, l.qty - 1),
                            serials: l.serials.slice(0, Math.max(1, l.qty - 1)),
                          })
                        }
                      >
                        <Minus size={13} />
                      </button>
                      <input
                        className="w-10 text-center text-sm"
                        value={l.qty}
                        onChange={(e) =>
                          setLine(l.key, {
                            qty: Math.max(
                              1,
                              Math.round(Number(e.target.value) || 1),
                            ),
                          })
                        }
                        aria-label={`Quantity of ${l.name}`}
                      />
                      <button
                        type="button"
                        className="px-2 py-1"
                        aria-label="One more"
                        onClick={() => setLine(l.key, { qty: l.qty + 1 })}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  )}
                  <span className="text-xs text-slate-500">{l.unit}</span>
                  <input
                    className="w-24 rounded border border-slate-200 px-2 py-1 text-xs"
                    placeholder="Discount"
                    value={l.discount ? toMajor(l.discount, cur) : ''}
                    onChange={(e) =>
                      setLine(l.key, { discount: toMinor(e.target.value, cur) })
                    }
                    aria-label={`Discount on ${l.name}`}
                  />
                  {isManager && (
                    <input
                      className="w-24 rounded border border-slate-200 px-2 py-1 text-xs"
                      placeholder="Price"
                      value={
                        l.override !== undefined ? toMajor(l.override, cur) : ''
                      }
                      onChange={(e) =>
                        setLine(l.key, {
                          override:
                            e.target.value === ''
                              ? undefined
                              : toMinor(e.target.value, cur),
                        })
                      }
                      aria-label={`Price of ${l.name}`}
                    />
                  )}
                </div>
                {l.track_serials && (
                  <input
                    className={`${input} mt-2 text-xs`}
                    placeholder={`Scan ${l.qty} serial number(s), separated by commas`}
                    value={l.serials.join(', ')}
                    onChange={(e) =>
                      setLine(l.key, {
                        serials: e.target.value.split(/[\s,]+/).filter(Boolean),
                      })
                    }
                    aria-label={`Serial numbers for ${l.name}`}
                  />
                )}
              </div>
            );
          })}
          {!cart.length && shift && (
            <p className="p-8 text-center text-sm text-slate-400">
              Scan or tap products to add them.
            </p>
          )}
        </div>
        <div className="space-y-2 border-t border-slate-200 p-4">
          <div className="grid grid-cols-2 gap-2">
            <input
              className={input}
              placeholder="Customer phone"
              value={customer.phone}
              onChange={(e) =>
                setCustomer({ ...customer, phone: e.target.value })
              }
              aria-label="Customer phone"
            />
            <input
              className={input}
              placeholder="Customer name"
              value={customer.name}
              onChange={(e) =>
                setCustomer({ ...customer, name: e.target.value })
              }
              aria-label="Customer name"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500" htmlFor="cart-pct">
              Cart discount %
            </label>
            <input
              id="cart-pct"
              className="w-20 rounded border border-slate-200 px-2 py-1 text-sm"
              value={cartPct}
              onChange={(e) => setCartPct(e.target.value)}
            />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          {quote && (
            <dl className="space-y-0.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <dt>Subtotal</dt>
                <dd>{money(quote.subtotal, cur)}</dd>
              </div>
              {quote.discount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <dt>Discounts</dt>
                  <dd>−{money(quote.discount, cur)}</dd>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <dt>Tax{outlet.tax_inclusive ? ' (included)' : ''}</dt>
                <dd>{money(quote.tax, cur)}</dd>
              </div>
              {quote.rounding !== 0 && (
                <div className="flex justify-between text-slate-600">
                  <dt>Rounding</dt>
                  <dd>{money(quote.rounding, cur)}</dd>
                </div>
              )}
              <div className="flex justify-between pt-1 text-xl font-bold text-slate-900">
                <dt>Total</dt>
                <dd>{money(quote.total, cur)}</dd>
              </div>
            </dl>
          )}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className={btnGhost}
              disabled={!cart.length}
              onClick={() => void hold()}
            >
              Hold
            </button>
            <button
              type="button"
              className={btnDanger}
              disabled={!cart.length}
              onClick={() => window.confirm('Clear this cart?') && reset()}
            >
              <Trash2 size={15} /> Clear
            </button>
            <button
              type="button"
              className={`${btnPrimary} text-base`}
              disabled={!cart.length || !quote || !shift || !!error}
              onClick={() => setPaying(true)}
            >
              Pay (F9)
            </button>
          </div>
        </div>
      </div>

      {paying && quote && (
        <PayDialog
          authFetch={authFetch}
          currency={cur}
          total={quote.total}
          needsRx={cart.some((l) => l.prescription_required)}
          body={{ ...body, held_sale_id: heldId || undefined }}
          onClose={() => setPaying(false)}
          onDone={(s) => {
            setPaying(false);
            setSale(s);
            reset();
            void loadShift();
          }}
        />
      )}
      {sale && (
        <ReceiptDialog
          authFetch={authFetch}
          sale={sale}
          onClose={() => {
            setSale(null);
            scanRef.current?.focus();
          }}
        />
      )}
      {heldOpen && (
        <HeldDialog
          authFetch={authFetch}
          outletId={outlet.id}
          onClose={() => setHeldOpen(false)}
          onResume={(h) => {
            setCart(
              h.cart.lines.map((l) => ({
                ...l,
                key: `${l.variant_id}-${Math.random()}`,
              })),
            );
            setCustomer(h.cart.customer || { name: '', phone: '' });
            setCartPct(String(h.cart.cart_discount_percent || ''));
            setHeldId(h.id);
            setHeldOpen(false);
          }}
        />
      )}
      {shiftMenu && (
        <ShiftDialog
          authFetch={authFetch}
          currency={cur}
          registerId={registerId}
          shift={shift}
          mode={shiftMenu}
          onClose={() => setShiftMenu(null)}
          onChanged={() => {
            setShiftMenu(null);
            void loadShift();
          }}
        />
      )}
    </div>
  );
}

function PayDialog({
  authFetch,
  currency,
  total,
  needsRx,
  body,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  currency: string;
  total: number;
  needsRx: boolean;
  body: object;
  onClose: () => void;
  onDone: (s: Sale) => void;
}) {
  const [tenders, setTenders] = useState<Tender[]>([
    {
      method: 'cash',
      amount: toMajor(total, currency),
      reference: '',
      gift_card_code: '',
    },
  ]);
  const [rx, setRx] = useState({ patient: '', doctor: '', number: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const paid = tenders.reduce((a, t) => a + toMinor(t.amount, currency), 0);
  const due = Math.max(0, total - paid);
  const cashPaid = tenders
    .filter((t) => t.method === 'cash')
    .reduce((a, t) => a + toMinor(t.amount, currency), 0);
  const change = Math.max(0, Math.min(cashPaid, paid - total));
  const step = 10 ** (currency.toLowerCase() === 'pkr' ? 4 : 3); // Rs 100 / $10 style notes
  const quick = [
    total,
    Math.ceil(total / step) * step,
    Math.ceil(total / (step * 5)) * step * 5,
    Math.ceil(total / (step * 10)) * step * 10,
  ].filter((v, i, a) => a.indexOf(v) === i);
  const set = (i: number, p: Partial<Tender>) =>
    setTenders((t) => t.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const complete = async () => {
    setBusy(true);
    setError('');
    try {
      const sale = await api<Sale>(authFetch, '/api/pos/checkout', 'POST', {
        ...body,
        payments: tenders
          .filter((t) => toMinor(t.amount, currency) > 0)
          .map((t) => ({ ...t, amount: toMinor(t.amount, currency) })),
        prescription: needsRx ? rx : undefined,
      });
      onDone(sale);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Take payment · ${money(total, currency)}`} onClose={onClose}>
      <div className="space-y-3">
        {tenders.map((t, i) => (
          <div
            key={i}
            className="space-y-2 rounded-lg border border-slate-200 p-3"
          >
            <div className="flex flex-wrap gap-1.5">
              {METHODS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => set(i, { method: m.key })}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${t.method === m.key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  {m.icon} {m.label}
                </button>
              ))}
              {tenders.length > 1 && (
                <button
                  type="button"
                  className="ml-auto text-xs text-red-600"
                  onClick={() => setTenders((x) => x.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                className={`${input} text-lg font-semibold`}
                inputMode="decimal"
                value={t.amount}
                onChange={(e) => set(i, { amount: e.target.value })}
                aria-label="Amount"
              />
              {t.method !== 'cash' &&
                t.method !== 'online' &&
                t.method !== 'gift_card' && (
                  <input
                    className={input}
                    placeholder={
                      t.method === 'card'
                        ? 'Last 4 digits / slip no.'
                        : 'Transaction ID'
                    }
                    value={t.reference}
                    onChange={(e) => set(i, { reference: e.target.value })}
                    aria-label="Reference"
                  />
                )}
              {t.method === 'gift_card' && (
                <input
                  className={input}
                  placeholder="Gift card code"
                  value={t.gift_card_code}
                  onChange={(e) => set(i, { gift_card_code: e.target.value })}
                  aria-label="Gift card code"
                />
              )}
            </div>
            {t.method === 'cash' && (
              <div className="flex flex-wrap gap-1.5">
                {quick.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs hover:bg-slate-50"
                    onClick={() => set(i, { amount: toMajor(q, currency) })}
                  >
                    {money(q, currency)}
                  </button>
                ))}
              </div>
            )}
            {t.method === 'online' && (
              <p className="text-xs text-slate-500">
                The customer scans a QR code and pays with any card or wallet
                you connected under Invoices & Payments. The sale completes when
                the payment arrives.
              </p>
            )}
          </div>
        ))}
        {due > 0 && (
          <button
            type="button"
            className="text-sm font-medium text-amber-700 hover:underline"
            onClick={() =>
              setTenders((t) => [
                ...t,
                {
                  method: 'card',
                  amount: toMajor(due, currency),
                  reference: '',
                  gift_card_code: '',
                },
              ])
            }
          >
            + Split: add another payment for {money(due, currency)}
          </button>
        )}
        {needsRx && (
          <div className="grid gap-2 rounded-lg bg-amber-50 p-3 sm:grid-cols-3">
            <p className="text-xs font-medium text-amber-800 sm:col-span-3">
              Prescription medicine in this sale
            </p>
            <input
              className={input}
              placeholder="Patient name"
              value={rx.patient}
              onChange={(e) => setRx({ ...rx, patient: e.target.value })}
              aria-label="Patient name"
            />
            <input
              className={input}
              placeholder="Doctor name"
              value={rx.doctor}
              onChange={(e) => setRx({ ...rx, doctor: e.target.value })}
              aria-label="Doctor name"
            />
            <input
              className={input}
              placeholder="Prescription no."
              value={rx.number}
              onChange={(e) => setRx({ ...rx, number: e.target.value })}
              aria-label="Prescription number"
            />
          </div>
        )}
        <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
          <span>{due > 0 ? 'Still due' : 'Change to give'}</span>
          <strong className={due > 0 ? 'text-red-600' : 'text-emerald-700'}>
            {money(due > 0 ? due : change, currency)}
          </strong>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={`${btnPrimary} w-full py-3 text-base`}
          disabled={busy || due > 0}
          onClick={() => void complete()}
        >
          {busy ? 'Completing…' : 'Complete sale'}
        </button>
      </div>
    </Modal>
  );
}

function ReceiptDialog({
  authFetch,
  sale: initial,
  onClose,
}: {
  authFetch: AuthFetch;
  sale: Sale;
  onClose: () => void;
}) {
  const [sale, setSale] = useState(initial);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (sale.status !== 'awaiting_payment') return;
    const t = setInterval(async () => {
      const r = await authFetch(`/api/pos/sales/${sale.id}`);
      if (r.ok) setSale(await r.json());
    }, 3000);
    return () => clearInterval(t);
  }, [authFetch, sale.id, sale.status]);
  const path = new URL(sale.receipt_url, window.location.origin).pathname;
  const shareText = encodeURIComponent(
    `Your receipt ${sale.number}: ${sale.receipt_url}`,
  );
  const phone = (sale.customer_phone || '')
    .replace(/\D/g, '')
    .replace(/^0/, '92');
  return (
    <Modal
      title={
        sale.status === 'awaiting_payment'
          ? 'Waiting for online payment'
          : `Sale ${sale.number} complete`
      }
      onClose={onClose}
    >
      {sale.status === 'awaiting_payment' && sale.pay_url ? (
        <div className="space-y-3 text-center">
          <QR text={sale.pay_url} />
          <p className="text-sm text-slate-600">
            Ask the customer to scan and pay {money(sale.total, sale.currency)}.
            This updates by itself.
          </p>
          <a
            className="text-xs text-amber-700 underline"
            href={sale.pay_url}
            target="_blank"
            rel="noreferrer"
          >
            Open the payment page
          </a>
          <button
            type="button"
            className={`${btnDanger} w-full`}
            onClick={async () => {
              if (!window.confirm('Cancel this sale? Nothing will be charged.'))
                return;
              await authFetch(`/api/pos/sales/${sale.id}/cancel`, {
                method: 'POST',
              });
              onClose();
            }}
          >
            Cancel sale
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {sale.change_due > 0 && (
            <div className="rounded-lg bg-emerald-50 p-3 text-center text-lg font-semibold text-emerald-700">
              Change: {money(sale.change_due, sale.currency)}
            </div>
          )}
          <iframe
            ref={frame}
            title="Receipt"
            src={path}
            className="h-80 w-full rounded-lg border border-slate-200 bg-white"
          />
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className={btnGhost}
              onClick={() => frame.current?.contentWindow?.print()}
            >
              <Printer size={15} /> Print
            </button>
            <a
              className={btnGhost}
              href={
                phone
                  ? `https://wa.me/${phone}?text=${shareText}`
                  : `https://wa.me/?text=${shareText}`
              }
              target="_blank"
              rel="noreferrer"
            >
              <Share2 size={15} /> WhatsApp
            </a>
            <button type="button" className={btnPrimary} onClick={onClose}>
              New sale
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

interface Held {
  id: string;
  number: string;
  customer_name: string;
  notes: string;
  created_at: string;
  cashier_email: string;
  cart: {
    lines: CartLine[];
    customer?: { name: string; phone: string };
    cart_discount_percent?: number;
  };
}
function HeldDialog({
  authFetch,
  outletId,
  onClose,
  onResume,
}: {
  authFetch: AuthFetch;
  outletId: string;
  onClose: () => void;
  onResume: (h: Held) => void;
}) {
  const [list, setList] = useState<Held[]>([]);
  const load = useCallback(
    async () =>
      setList(
        await api<Held[]>(authFetch, `/api/pos/held?outletId=${outletId}`),
      ),
    [authFetch, outletId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Modal title="Held carts" onClose={onClose}>
      <ul className="divide-y divide-slate-100">
        {list.map((h) => (
          <li key={h.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">
                {h.customer_name || h.notes || h.number}
              </p>
              <p className="text-xs text-slate-500">
                {h.cart.lines.length} items ·{' '}
                {new Date(h.created_at).toLocaleTimeString()} ·{' '}
                {h.cashier_email}
              </p>
            </div>
            <button
              type="button"
              className={btnPrimary}
              onClick={() => onResume(h)}
            >
              Resume
            </button>
            <button
              type="button"
              className="oc-icon-btn p-1.5"
              aria-label="Delete held cart"
              onClick={async () => {
                await authFetch(`/api/pos/held/${h.id}`, { method: 'DELETE' });
                void load();
              }}
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
        {!list.length && (
          <p className="py-6 text-center text-sm text-slate-400">
            No held carts.
          </p>
        )}
      </ul>
    </Modal>
  );
}

function ShiftDialog({
  authFetch,
  currency,
  registerId,
  shift,
  mode,
  onClose,
  onChanged,
}: {
  authFetch: AuthFetch;
  currency: string;
  registerId: string;
  shift: Shift | null;
  mode: 'open' | 'manage';
  onClose: () => void;
  onChanged: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [counted, setCounted] = useState('');
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (mode === 'open' || !shift)
    return (
      <Modal title="Open shift" onClose={onClose}>
        <div className="space-y-3">
          <Field id="float" title="Cash in the drawer to start (float)">
            <input
              id="float"
              className={input}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          {error && <Notice kind="error">{error}</Notice>}
          <button
            type="button"
            className={btnPrimary}
            onClick={() =>
              run(() =>
                api(authFetch, '/api/pos/shifts/open', 'POST', {
                  register_id: registerId,
                  opening_float: toMinor(amount, currency),
                }),
              )
            }
          >
            Open shift
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title="Shift" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3">
          <span>Opened</span>
          <span className="text-right">
            {new Date(shift.shift.opened_at).toLocaleString()}
          </span>
          <span>Float</span>
          <span className="text-right">
            {money(shift.shift.opening_float, currency)}
          </span>
          {shift.by_method.map((m) => (
            <span key={m.method} className="contents">
              <span className="capitalize">{m.method.replace('_', ' ')}</span>
              <span className="text-right">{money(m.amount, currency)}</span>
            </span>
          ))}
          <span className="font-semibold">Cash expected in drawer</span>
          <span className="text-right font-semibold">
            {money(shift.expected_cash, currency)}
          </span>
        </div>
        <div className="space-y-2">
          <p className="font-medium text-slate-800">Cash in or out</p>
          <div className="flex gap-2">
            <input
              className={input}
              inputMode="decimal"
              placeholder="Amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-label="Amount"
            />
            <input
              className={input}
              placeholder="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label="Reason"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={btnGhost}
              onClick={() =>
                run(() =>
                  api(
                    authFetch,
                    `/api/pos/shifts/${shift.shift.id}/cash`,
                    'POST',
                    {
                      kind: 'pay_in',
                      amount: toMinor(amount, currency),
                      reason,
                    },
                  ),
                )
              }
            >
              Pay in
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() =>
                run(() =>
                  api(
                    authFetch,
                    `/api/pos/shifts/${shift.shift.id}/cash`,
                    'POST',
                    {
                      kind: 'pay_out',
                      amount: toMinor(amount, currency),
                      reason,
                    },
                  ),
                )
              }
            >
              Pay out
            </button>
          </div>
        </div>
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <p className="font-medium text-slate-800">Close shift</p>
          <input
            className={input}
            inputMode="decimal"
            placeholder="Cash counted in the drawer"
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
            aria-label="Cash counted"
          />
          {counted && (
            <p
              className={
                toMinor(counted, currency) === shift.expected_cash
                  ? 'text-emerald-700'
                  : 'text-red-600'
              }
            >
              Difference:{' '}
              {money(
                toMinor(counted, currency) - shift.expected_cash,
                currency,
              )}
            </p>
          )}
          <button
            type="button"
            className={btnPrimary}
            disabled={!counted}
            onClick={() =>
              run(() =>
                api(
                  authFetch,
                  `/api/pos/shifts/${shift.shift.id}/close`,
                  'POST',
                  { counted_cash: toMinor(counted, currency) },
                ),
              )
            }
          >
            Close shift
          </button>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
