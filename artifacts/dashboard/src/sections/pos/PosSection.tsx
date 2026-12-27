import { useCallback, useEffect, useState } from 'react';
import type { AuthFetch, Boot } from './shared';
import { api, btnPrimary, Notice } from './shared';
import { Terminal } from './Terminal';
import { ProductsTab, PromotionsTab } from './Catalog';
import { ExpiryTab, PurchasingTab, StockTab } from './Inventory';
import { ReportsTab, SalesTab, SetupTab } from './Admin';

type Tab =
  | 'sell'
  | 'sales'
  | 'products'
  | 'stock'
  | 'expiry'
  | 'purchasing'
  | 'promotions'
  | 'reports'
  | 'setup';

function remember(key: string, value?: string) {
  try {
    if (value === undefined) return localStorage.getItem(key) || '';
    localStorage.setItem(key, value);
  } catch {
    /* storage may be blocked */
  }
  return value || '';
}

export function PosSection({ authFetch }: { authFetch: AuthFetch }) {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('sell');
  const [outletId, setOutletIdState] = useState(() =>
    remember('oc-pos-outlet'),
  );
  const [registerId, setRegisterIdState] = useState(() =>
    remember('oc-pos-register'),
  );
  const setOutletId = (v: string) =>
    setOutletIdState(remember('oc-pos-outlet', v));
  const setRegisterId = (v: string) =>
    setRegisterIdState(remember('oc-pos-register', v));

  const load = useCallback(async () => {
    try {
      setBoot(await api<Boot>(authFetch, '/api/pos/bootstrap'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);

  const sellable = boot?.outlets.filter((o) => o.kind !== 'warehouse') || [];
  const outlet = sellable.find((o) => o.id === outletId) || sellable[0];
  useEffect(() => {
    if (outlet && outlet.id !== outletId)
      setOutletIdState(remember('oc-pos-outlet', outlet.id));
    if (outlet && !outlet.registers.some((r) => r.id === registerId))
      setRegisterIdState(
        remember('oc-pos-register', outlet.registers[0]?.id || ''),
      );
  }, [outlet, outletId, registerId]);

  if (error)
    return (
      <div className="p-6">
        <Notice kind="error">{error}</Notice>
      </div>
    );
  if (!boot) return <p className="p-6 text-sm text-slate-500">Loading…</p>;

  const manager = boot.is_admin || boot.manager_of.length > 0;
  const tabs: [Tab, string, boolean][] = [
    ['sell', 'Sell', true],
    ['sales', 'Sales', true],
    ['products', 'Products', true],
    ['stock', 'Stock', true],
    ['expiry', 'Expiry', true],
    ['purchasing', 'Purchasing', manager],
    ['promotions', 'Promotions', true],
    ['reports', 'Reports', manager],
    ['setup', 'Setup', true],
  ];

  if (!boot.outlets.length)
    return (
      <div className="mx-auto max-w-xl space-y-4 p-6">
        <h2 className="text-lg font-semibold text-slate-900">
          Set up your point of sale
        </h2>
        <p className="text-sm text-slate-600">
          Create your first outlet (a shop, branch or mall unit). You can add
          more outlets, tills and staff later, then add products and start
          selling.
        </p>
        {boot.is_admin ? (
          <SetupTab authFetch={authFetch} boot={boot} reloadBoot={load} />
        ) : (
          <Notice kind="info">
            Ask an admin to create an outlet and add you to it.
          </Notice>
        )}
      </div>
    );

  return (
    <div className="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="flex flex-1 gap-1 overflow-x-auto">
          {tabs
            .filter((t) => t[2])
            .map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${tab === k ? 'border-amber-500 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
              >
                {l}
              </button>
            ))}
        </div>
        {tab === 'sell' && sellable.length > 1 && (
          <select
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm"
            value={outlet?.id}
            onChange={(e) => setOutletId(e.target.value)}
            aria-label="Outlet"
          >
            {sellable.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'sell' &&
          (outlet ? (
            <Terminal
              key={outlet.id}
              authFetch={authFetch}
              boot={boot}
              outlet={outlet}
              registerId={registerId}
              setRegisterId={setRegisterId}
            />
          ) : (
            <div className="p-6">
              <Notice kind="info">No outlet you can sell in.</Notice>{' '}
              <button
                type="button"
                className={btnPrimary}
                onClick={() => setTab('setup')}
              >
                Open setup
              </button>
            </div>
          ))}
        {tab === 'sales' && (
          <SalesTab authFetch={authFetch} boot={boot} registerId={registerId} />
        )}
        {tab === 'products' && (
          <ProductsTab
            authFetch={authFetch}
            boot={boot}
            canEdit={manager}
            reloadBoot={load}
          />
        )}
        {tab === 'stock' && (
          <StockTab authFetch={authFetch} boot={boot} canEdit={manager} />
        )}
        {tab === 'expiry' && <ExpiryTab authFetch={authFetch} boot={boot} />}
        {tab === 'purchasing' && (
          <PurchasingTab authFetch={authFetch} boot={boot} />
        )}
        {tab === 'promotions' && (
          <PromotionsTab authFetch={authFetch} boot={boot} canEdit={manager} />
        )}
        {tab === 'reports' && <ReportsTab authFetch={authFetch} boot={boot} />}
        {tab === 'setup' && (
          <SetupTab authFetch={authFetch} boot={boot} reloadBoot={load} />
        )}
      </div>
    </div>
  );
}
