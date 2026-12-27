import { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RefreshCw } from 'lucide-react';
import { api, btnGhost, Notice, type AuthFetch } from './pos/shared';

const compactSelect =
  'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400/40';

interface Metrics {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  ctr: number;
  cpc: number;
  leads: number;
}
export interface Campaign extends Metrics {
  id: string;
  name: string;
  objective: string;
  status: string;
  effective_status: string;
  daily_budget: number | null;
  lifetime_budget: number | null;
}
interface Overview {
  account: { account_id: string; name: string; currency: string };
  preset: string;
  totals: Metrics;
  campaigns: Campaign[];
}
interface Account {
  account_id: string;
  name: string;
  currency: string;
}

export const PRESETS: [string, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['last_7d', 'Last 7 days'],
  ['last_14d', 'Last 14 days'],
  ['last_30d', 'Last 30 days'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['maximum', 'All time'],
];

/** Facebook reports spend in the account currency's major unit and budgets in minor units. */
export function fmtMoney(v: number, currency: string, minor = false) {
  const value = minor ? v / 100 : v;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export const fmtNum = (v: number) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(v || 0);

/** "Active", "Paused", or Facebook's other delivery states in plain words. */
export function statusLabel(c: Pick<Campaign, 'status' | 'effective_status'>) {
  const map: Record<string, string> = {
    ACTIVE: 'Active',
    PAUSED: 'Paused',
    CAMPAIGN_PAUSED: 'Paused',
    ADSET_PAUSED: 'Ad sets paused',
    IN_PROCESS: 'Processing',
    WITH_ISSUES: 'Has issues',
    PENDING_REVIEW: 'In review',
    DISAPPROVED: 'Rejected',
    ARCHIVED: 'Archived',
    DELETED: 'Deleted',
  };
  return (
    map[c.effective_status] || map[c.status] || c.effective_status || c.status
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}

export function AdsSection({
  authFetch,
  canEdit,
  onOpenMeta,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  onOpenMeta: () => void;
}) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [accountId, setAccountId] = useState('');
  const [preset, setPreset] = useState('last_7d');
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    api<{ ad_accounts: Account[] }>(authFetch, '/api/meta/status')
      .then((s) => {
        setAccounts(s.ad_accounts);
        setAccountId((cur) => cur || s.ad_accounts[0]?.account_id || '');
      })
      .catch(() => setAccounts([]));
  }, [authFetch]);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    setError('');
    try {
      setData(
        await api<Overview>(
          authFetch,
          `/api/meta/ads/${accountId}?preset=${preset}`,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [authFetch, accountId, preset]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (
    c: Campaign,
    body: { status?: string; daily_budget?: number },
  ) => {
    setBusyId(c.id);
    setError('');
    try {
      await api(
        authFetch,
        `/api/meta/ads/${accountId}/campaigns/${c.id}`,
        'POST',
        body,
      );
      setData((d) =>
        d
          ? {
              ...d,
              campaigns: d.campaigns.map((x) =>
                x.id === c.id
                  ? {
                      ...x,
                      ...body,
                      ...(body.status ? { effective_status: body.status } : {}),
                    }
                  : x,
              ),
            }
          : d,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const cur =
    data?.account.currency ||
    accounts?.find((a) => a.account_id === accountId)?.currency ||
    'USD';
  if (accounts && !accounts.length)
    return (
      <div className="mx-auto w-full max-w-3xl flex-1 p-6">
        <h1 className="mb-2 text-xl font-semibold text-slate-900">
          Ads Manager
        </h1>
        <Notice kind="info">
          No ad accounts yet. Connect Facebook (with ad account access) under
          Configure → Facebook & Instagram.{' '}
          <button type="button" className="underline" onClick={onOpenMeta}>
            Open it
          </button>
        </Notice>
      </div>
    );
  return (
    <div className="mx-auto w-full max-w-6xl flex-1 overflow-y-auto p-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold text-slate-900">
          Ads Manager
        </h1>
        <select
          className={compactSelect}
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          aria-label="Ad account"
        >
          {(accounts || []).map((a) => (
            <option key={a.account_id} value={a.account_id}>
              {a.name || `act_${a.account_id}`}
            </option>
          ))}
        </select>
        <select
          className={compactSelect}
          value={preset}
          onChange={(e) => setPreset(e.target.value)}
          aria-label="Date range"
        >
          {PRESETS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={btnGhost}
          onClick={() => void load()}
          aria-label="Refresh"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {data && (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Tile
              label="Amount spent"
              value={fmtMoney(data.totals.spend, cur)}
            />
            <Tile label="Impressions" value={fmtNum(data.totals.impressions)} />
            <Tile label="Reach" value={fmtNum(data.totals.reach)} />
            <Tile label="Clicks" value={fmtNum(data.totals.clicks)} />
            <Tile
              label="Cost per click"
              value={fmtMoney(data.totals.cpc, cur)}
            />
            <Tile label="Leads" value={fmtNum(data.totals.leads)} />
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Campaign</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Daily budget</th>
                  <th className="px-3 py-2.5 text-right">Spent</th>
                  <th className="px-3 py-2.5 text-right">Impressions</th>
                  <th className="px-3 py-2.5 text-right">Clicks</th>
                  <th className="px-3 py-2.5 text-right">CTR</th>
                  <th className="px-3 py-2.5 text-right">Leads</th>
                  {canEdit && <th className="px-3 py-2.5" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.campaigns.map((c) => {
                  const active = c.status === 'ACTIVE';
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-900">{c.name}</p>
                        <p className="text-xs text-slate-400">
                          {c.objective
                            .replace(/^OUTCOME_/, '')
                            .replace(/_/g, ' ')
                            .toLowerCase()}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}
                        >
                          {statusLabel(c)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {c.daily_budget != null ? (
                          canEdit ? (
                            <button
                              type="button"
                              className="text-slate-800 underline decoration-dotted"
                              disabled={busyId === c.id}
                              onClick={() => {
                                const v = window.prompt(
                                  `New daily budget for “${c.name}” (${cur})`,
                                  (c.daily_budget! / 100).toFixed(2),
                                );
                                if (v != null && Number(v) > 0)
                                  void change(c, {
                                    daily_budget: Math.round(Number(v) * 100),
                                  });
                              }}
                            >
                              {fmtMoney(c.daily_budget, cur, true)}
                            </button>
                          ) : (
                            fmtMoney(c.daily_budget, cur, true)
                          )
                        ) : c.lifetime_budget != null ? (
                          <span className="text-xs text-slate-500">
                            {fmtMoney(c.lifetime_budget, cur, true)} lifetime
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            Set on ad sets
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {fmtMoney(c.spend, cur)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {fmtNum(c.impressions)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {fmtNum(c.clicks)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {c.ctr ? `${c.ctr.toFixed(2)}%` : '–'}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {fmtNum(c.leads)}
                      </td>
                      {canEdit && (
                        <td className="px-3 py-2.5 text-right">
                          {(c.status === 'ACTIVE' || c.status === 'PAUSED') && (
                            <button
                              type="button"
                              className={`${btnGhost} px-2 py-1 text-xs`}
                              disabled={busyId === c.id}
                              onClick={() =>
                                void change(c, {
                                  status: active ? 'PAUSED' : 'ACTIVE',
                                })
                              }
                            >
                              {active ? (
                                <>
                                  <Pause size={13} /> Pause
                                </>
                              ) : (
                                <>
                                  <Play size={13} /> Resume
                                </>
                              )}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!data.campaigns.length && (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-8 text-center text-sm text-slate-400"
                    >
                      No campaigns in this ad account.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
