import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { X } from 'lucide-react';

export type AuthFetch = (url: string, opts?: RequestInit) => Promise<Response>;

export interface Register {
  id: string;
  name: string;
  outlet_id: string;
}
export interface Outlet {
  id: string;
  name: string;
  code: string;
  kind: string;
  address: string;
  phone: string;
  tax_number: string;
  tax_inclusive: boolean;
  receipt_header: string;
  receipt_footer: string;
  active: boolean;
  registers: Register[];
  staff: { agent_id: string; role: 'cashier' | 'manager' }[];
}
export interface Category {
  id: string;
  name: string;
}
export interface Variant {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  price: number;
  cost: number;
  active?: boolean;
  stock?: Record<string, string>;
}
export interface Product {
  id: string;
  name: string;
  brand: string;
  unit: string;
  sold_by_weight: boolean;
  track_stock: boolean;
  track_batches: boolean;
  track_serials: boolean;
  prescription_required: boolean;
  generic_name: string;
  tax_rate: string | number;
  reorder_level: string | number;
  active: boolean;
  category_id: string | null;
  category_name: string | null;
  stock: string | number;
  variants: Variant[];
  scale_code?: string | null;
  description?: string;
  warranty_months?: number;
}
export interface Settings {
  currency: string;
  rounding_step: number;
  scale_prefixes: string;
  scale_item_digits: number;
  scale_mode: 'weight' | 'price';
  allow_negative_stock: boolean;
  receipt_note: string;
}
export interface Boot {
  settings: Settings;
  outlets: Outlet[];
  categories: Category[];
  manager_of: string[];
  is_admin: boolean;
  units: string[];
}

const ZERO_DECIMAL = ['jpy', 'krw', 'vnd', 'clp', 'ugx', 'xaf', 'xof'];
export const decimals = (c: string) =>
  ZERO_DECIMAL.includes(String(c).toLowerCase()) ? 0 : 2;
/** Minor units → formatted money. */
export function money(minor: number | string, currency: string) {
  const n = Number(minor || 0) / 10 ** decimals(currency);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(currency || 'pkr').toUpperCase(),
      maximumFractionDigits: decimals(currency),
    }).format(n);
  } catch {
    return `${n.toFixed(decimals(currency))} ${String(currency).toUpperCase()}`;
  }
}
/** Major units typed by a person → minor units. */
export const toMinor = (v: string | number, currency: string) =>
  Math.round(
    Number(String(v).replace(/[^\d.-]/g, '') || 0) * 10 ** decimals(currency),
  );
export const toMajor = (minor: number | string, currency: string) =>
  (Number(minor || 0) / 10 ** decimals(currency)).toFixed(decimals(currency));
export const fmtQty = (q: number | string) => {
  const n = Number(q);
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '');
};

export async function readError(r: Response) {
  try {
    return (await r.json()).error || `Request failed (${r.status})`;
  } catch {
    return `Request failed (${r.status})`;
  }
}
export async function api<T>(
  authFetch: AuthFetch,
  url: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const r = await authFetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(await readError(r));
  return r.json() as Promise<T>;
}

/** Parses CSV text into objects keyed by lower-case header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return rows
    .slice(1)
    .map((r) =>
      Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])),
    );
}

export const input =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-100';
export const label = 'block text-xs font-medium text-slate-600 mb-1';
const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
export const btnPrimary = `${btn} bg-slate-900 text-white hover:bg-slate-800`;
export const btnGhost = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
export const btnDanger = `${btn} border border-red-200 bg-white text-red-600 hover:bg-red-50`;

export function Notice({
  kind,
  children,
}: {
  kind: 'error' | 'ok' | 'info';
  children: ReactNode;
}) {
  const cls =
    kind === 'error'
      ? 'border-red-200 bg-red-50 text-red-700'
      : kind === 'ok'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : 'border-amber-200 bg-amber-50 text-amber-800';
  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>
      {children}
    </div>
  );
}

export function Field({
  id,
  title,
  children,
  hint,
}: {
  id?: string;
  title: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div>
      <label className={label} htmlFor={id}>
        {title}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className={`mt-8 w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-xl bg-white p-5 shadow-xl`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="mb-4 flex items-center gap-2">
          <h2 className="flex-1 text-base font-semibold text-slate-900">
            {title}
          </h2>
          <button
            type="button"
            className="oc-icon-btn p-1.5"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
