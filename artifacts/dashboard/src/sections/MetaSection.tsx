import { useCallback, useEffect, useState } from 'react';
import {
  Facebook,
  Instagram,
  Link2Off,
  Megaphone,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  api,
  btnGhost,
  btnPrimary,
  Notice,
  type AuthFetch,
} from './pos/shared';

const compactSelect =
  'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400/40';

interface Page {
  id: string;
  brand_id: string | null;
  page_id: string;
  name: string;
  ig_user_id: string | null;
  ig_username: string | null;
  messenger_enabled: boolean;
  instagram_enabled: boolean;
  leads_enabled: boolean;
  subscribed: boolean;
  subscribe_error: string | null;
}
interface Status {
  configured: boolean;
  connection: {
    fb_user_name: string;
    expires_at: string | null;
    connected_at: string;
  } | null;
  pages: Page[];
  ad_accounts: {
    account_id: string;
    name: string;
    currency: string;
    status: number | null;
  }[];
  platform?: {
    webhook_url: string;
    redirect_uri: string;
    verify_token_set: boolean;
    app_id_set: boolean;
  };
}
export interface Lead {
  id: string;
  name: string;
  email: string;
  phone: string;
  answers: Record<string, string>;
  ad_name: string | null;
  campaign: string | null;
  page_name: string | null;
  created_at: string;
}

/** Reads the result Facebook Login sends back in the URL, once. */
export function loginResult(search: string) {
  const q = new URLSearchParams(search);
  const r = q.get('meta');
  if (!r) return null;
  if (r === 'connected') {
    const pages = Number(q.get('pages') || 0);
    const ads = Number(q.get('ads') || 0);
    const skipped = Number(q.get('skipped') || 0);
    return {
      kind: 'ok' as const,
      text: `Connected ${pages} ${pages === 1 ? 'Page' : 'Pages'} and ${ads} ad ${ads === 1 ? 'account' : 'accounts'}.${skipped ? ` ${skipped} ${skipped === 1 ? 'Page is' : 'Pages are'} already connected to another workspace and ${skipped === 1 ? 'was' : 'were'} skipped.` : ''}`,
    };
  }
  if (r === 'cancelled')
    return { kind: 'info' as const, text: 'Facebook login was cancelled.' };
  return {
    kind: 'error' as const,
    text: q.get('message') || 'Facebook login failed.',
  };
}

/** Lead form answers other than name, email and phone, as "Question: answer" lines. */
export function extraAnswers(answers: Record<string, string>) {
  const skip = new Set([
    'full_name',
    'name',
    'first_name',
    'last_name',
    'email',
    'work_email',
    'phone_number',
    'phone',
    'mobile_number',
  ]);
  return Object.entries(answers || {})
    .filter(([k]) => !skip.has(k))
    .map(([k, v]) => `${k.replace(/_/g, ' ').replace(/\?$/, '')}: ${v}`);
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={`flex items-center gap-2 text-sm ${disabled ? 'text-slate-400' : 'text-slate-700'}`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />{' '}
      {label}
    </label>
  );
}

export function MetaSection({
  authFetch,
  canEdit,
  canSeeLeads,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  canSeeLeads: boolean;
}) {
  const [st, setSt] = useState<Status | null>(null);
  const [tab, setTab] = useState<'connection' | 'leads'>('connection');
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [brands, setBrands] = useState<{ id: string; brand_name: string }[]>(
    [],
  );
  const [banner, setBanner] = useState(() =>
    loginResult(typeof window === 'undefined' ? '' : window.location.search),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSt(await api<Status>(authFetch, '/api/meta/status'));
    } catch (e) {
      setError((e as Error).message);
    }
    void api<{ id: string; brand_name: string }[]>(
      authFetch,
      '/api/channels/brands',
    )
      .then(setBrands)
      .catch(() => {});
  }, [authFetch]);
  useEffect(() => {
    void load();
    // Drop Facebook's result from the address bar so a refresh doesn't show it again.
    if (new URLSearchParams(window.location.search).get('meta'))
      history.replaceState({}, '', window.location.pathname);
  }, [load]);
  useEffect(() => {
    if (tab === 'leads' && leads === null)
      void api<Lead[]>(authFetch, '/api/meta/leads')
        .then(setLeads)
        .catch((e) => setError((e as Error).message));
  }, [authFetch, tab, leads]);

  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const { url } = await api<{ url: string }>(
        authFetch,
        '/api/meta/oauth/url',
      );
      window.location.href = url;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const patch = async (p: Page, change: Partial<Page>) => {
    try {
      const out = await api<Page>(
        authFetch,
        `/api/meta/pages/${p.id}`,
        'PATCH',
        change,
      );
      setSt((s) =>
        s ? { ...s, pages: s.pages.map((x) => (x.id === p.id ? out : x)) } : s,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto p-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold text-slate-900">
            Facebook & Instagram
          </h1>
          <p className="text-sm text-slate-500">
            Messenger and Instagram messages in your Inbox, Lead Ads in your
            contacts, and your ad accounts in Ads Manager.
          </p>
        </div>
        {canSeeLeads && (
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
            {(['connection', 'leads'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-md px-3 py-1.5 ${tab === t ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
              >
                {t === 'connection' ? 'Connection' : 'Leads'}
              </button>
            ))}
          </div>
        )}
      </div>
      {banner && (
        <div className="mb-4">
          <Notice kind={banner.kind}>
            {banner.text}{' '}
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => setBanner(null)}
            >
              Dismiss
            </button>
          </Notice>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {tab === 'connection' && st && (
        <>
          {!st.configured && (
            <div className="mb-4">
              <Notice kind="info">
                Facebook isn’t set up on this server yet. The platform owner
                needs to add a Meta app (META_APP_ID, META_APP_SECRET and
                META_WEBHOOK_VERIFY_TOKEN).
              </Notice>
            </div>
          )}
          <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
            {st.connection ? (
              <div className="flex flex-wrap items-center gap-3">
                <Facebook size={20} className="text-[#1877F2]" />
                <div className="mr-auto">
                  <p className="font-medium text-slate-900">
                    Connected as {st.connection.fb_user_name || 'Facebook user'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Since{' '}
                    {new Date(st.connection.connected_at).toLocaleDateString()}
                    {st.connection.expires_at &&
                      ` · reconnect before ${new Date(st.connection.expires_at).toLocaleDateString()} to keep Ads Manager working`}
                  </p>
                </div>
                {canEdit && st.configured && (
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={busy}
                    onClick={connect}
                  >
                    <RefreshCw size={15} /> Reconnect
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={async () => {
                      if (
                        window.confirm(
                          'Disconnect Facebook and Instagram? Messages and leads will stop arriving. Existing conversations stay in the Inbox.',
                        )
                      ) {
                        await api(authFetch, '/api/meta/connection', 'DELETE');
                        void load();
                      }
                    }}
                  >
                    <Link2Off size={15} /> Disconnect
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <div className="mr-auto">
                  <p className="font-medium text-slate-900">
                    Connect your Facebook Pages
                  </p>
                  <p className="text-sm text-slate-500">
                    Log in with Facebook and choose the Pages (and their
                    Instagram accounts) and ad accounts OmniCore can use.
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={busy || !st.configured}
                    onClick={connect}
                  >
                    <Facebook size={15} />{' '}
                    {busy ? 'Opening Facebook…' : 'Connect with Facebook'}
                  </button>
                )}
              </div>
            )}
          </section>

          {st.pages.length > 0 && (
            <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="mb-3 font-semibold text-slate-900">Pages</h2>
              <div className="space-y-3">
                {st.pages.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-slate-200 p-4"
                  >
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <p className="mr-auto font-medium text-slate-900">
                        {p.name}
                        {p.ig_username && (
                          <span className="ml-2 inline-flex items-center gap-1 text-sm font-normal text-slate-500">
                            <Instagram size={13} />@{p.ig_username}
                          </span>
                        )}
                      </p>
                      <select
                        className={`${compactSelect} py-1 text-xs`}
                        value={p.brand_id || ''}
                        disabled={!canEdit}
                        onChange={(e) =>
                          void patch(p, { brand_id: e.target.value || null })
                        }
                        aria-label={`Brand for ${p.name}`}
                      >
                        <option value="">Default brand</option>
                        {brands.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.brand_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-2">
                      <Toggle
                        label="Messenger to Inbox"
                        checked={p.messenger_enabled}
                        disabled={!canEdit}
                        onChange={(v) =>
                          void patch(p, { messenger_enabled: v })
                        }
                      />
                      <Toggle
                        label={
                          p.ig_user_id
                            ? 'Instagram DMs to Inbox'
                            : 'Instagram (no account linked)'
                        }
                        checked={p.instagram_enabled && Boolean(p.ig_user_id)}
                        disabled={!canEdit || !p.ig_user_id}
                        onChange={(v) =>
                          void patch(p, { instagram_enabled: v })
                        }
                      />
                      <Toggle
                        label="Lead Ads to Contacts"
                        checked={p.leads_enabled}
                        disabled={!canEdit}
                        onChange={(v) => void patch(p, { leads_enabled: v })}
                      />
                    </div>
                    {!p.subscribed && (
                      <p className="mt-2 text-xs text-amber-700">
                        Facebook didn’t accept the message subscription
                        {p.subscribe_error ? `: ${p.subscribe_error}` : ''}. Try
                        Reconnect.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {st.ad_accounts.length > 0 && (
            <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="mb-1 flex items-center gap-2 font-semibold text-slate-900">
                <Megaphone size={16} /> Ad accounts
              </h2>
              <p className="mb-3 text-sm text-slate-500">
                See results and pause, resume or change budgets under Marketing
                → Ads Manager.
              </p>
              <ul className="divide-y divide-slate-100 text-sm">
                {st.ad_accounts.map((a) => (
                  <li
                    key={a.account_id}
                    className="flex items-center gap-2 py-2"
                  >
                    <span className="mr-auto text-slate-800">
                      {a.name || `Account ${a.account_id}`}
                    </span>
                    <span className="text-xs text-slate-500">
                      {a.currency} · act_{a.account_id}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {st.platform && (
            <section className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-sm">
              <h2 className="mb-2 font-semibold text-slate-900">
                Platform setup (super admin only)
              </h2>
              <ul className="space-y-1 text-slate-600">
                <li>
                  Meta app:{' '}
                  {st.platform.app_id_set ? (
                    'set'
                  ) : (
                    <b>META_APP_ID / META_APP_SECRET missing</b>
                  )}
                </li>
                <li>
                  Webhook verify token:{' '}
                  {st.platform.verify_token_set ? (
                    'set'
                  ) : (
                    <b>META_WEBHOOK_VERIFY_TOKEN missing</b>
                  )}
                </li>
                <li>
                  Callback URL (objects <b>page</b> and <b>instagram</b>):{' '}
                  <code className="rounded bg-white px-1">
                    {st.platform.webhook_url}
                  </code>
                </li>
                <li>
                  Facebook Login redirect URI:{' '}
                  <code className="rounded bg-white px-1">
                    {st.platform.redirect_uri}
                  </code>
                </li>
              </ul>
            </section>
          )}
        </>
      )}

      {tab === 'leads' && (
        <section className="rounded-xl border border-slate-200 bg-white">
          {leads === null && (
            <p className="p-5 text-sm text-slate-500">Loading…</p>
          )}
          {leads?.length === 0 && (
            <p className="flex items-center gap-2 p-5 text-sm text-slate-500">
              <Users size={15} /> No leads yet. New Lead Ads submissions appear
              here and in Contacts.
            </p>
          )}
          {leads && leads.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {leads.map((l) => (
                <li key={l.id} className="p-4">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <p className="mr-auto font-medium text-slate-900">
                      {l.name || l.email || l.phone || 'Lead'}
                    </p>
                    <span className="text-xs text-slate-500">
                      {new Date(l.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600">
                    {[l.email, l.phone].filter(Boolean).join(' · ')}
                  </p>
                  <p className="text-xs text-slate-400">
                    {[l.page_name, l.campaign, l.ad_name]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {extraAnswers(l.answers).map((a) => (
                    <p key={a} className="text-xs text-slate-600">
                      {a}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
