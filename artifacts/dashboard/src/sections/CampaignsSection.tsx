import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowLeft,
  Bold,
  CalendarClock,
  Check,
  Code2,
  Copy,
  Eye,
  Heading2,
  Italic,
  Link2,
  List,
  Mail,
  MessageSquareText,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AuthFetch } from './AuditLogSection';

// ── Types ────────────────────────────────────────────────────────────────────
type Channel = 'email' | 'sms';
type Status =
  | 'draft'
  | 'scheduled'
  | 'sending'
  | 'completed'
  | 'cancelled'
  | 'failed';

interface Audience {
  brandId?: string;
  seenWithinDays?: number;
  source?: 'widget' | 'import';
}
export interface Campaign {
  id: string;
  name: string;
  channel: Channel;
  status: Status;
  subject: string;
  preheader: string;
  from_name: string;
  body: string;
  sms_provider_id: string | null;
  audience: Audience;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  unsubscribed: number;
  last_error: string | null;
  created_at: string;
  problems?: string[];
}
interface ProviderField {
  key: string;
  label: string;
  required?: boolean;
  secret?: boolean;
  multiline?: boolean;
  help?: string;
  placeholder?: string;
}
interface ProviderType {
  key: string;
  label: string;
  fields: ProviderField[];
}
interface SmsProvider {
  id: string;
  provider: string;
  label: string;
  from_number: string;
  is_default: boolean;
  settings: Record<string, string>;
  inbound_url: string;
}
interface Settings {
  default_country_code: string;
  footer_address: string;
  sms_opt_out_text: string;
}
interface Brand {
  id: string;
  brand_name: string;
}
interface Message {
  id: string;
  address: string;
  status: string;
  error: string | null;
  sent_at: string | null;
  unsubscribed_at: string | null;
  display_name: string | null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
const MERGE_TAGS = [
  'first_name',
  'last_name',
  'name',
  'email',
  'phone',
  'brand',
];

/** Same rules as the server (campaigns/render.js): parts an SMS will use. */
// eslint-disable-next-line no-control-regex
const NON_GSM = /[^\u0000-\u007f£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà€]/;
export function smsParts(text: string) {
  const unicode = NON_GSM.test(text);
  const len = unicode
    ? [...text].length
    : text.length + (text.match(/[\^{}\\[~\]|€]/g) || []).length;
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  const parts = len === 0 ? 0 : len <= single ? 1 : Math.ceil(len / multi);
  return { length: len, parts, unicode };
}

/** Parses CSV text into rows of { name, email, phone } by header names. */
export function parseContactsCsv(text: string) {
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
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) =>
    head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iName = find('name', 'full name');
  const iFirst = find('first');
  const iLast = find('last');
  const iEmail = find('email', 'e-mail');
  const iPhone = find('phone', 'mobile', 'cell', 'whatsapp', 'number');
  return rows.slice(1).map((r) => ({
    name:
      (iName >= 0 && iName !== iFirst && iName !== iLast
        ? r[iName]
        : [iFirst >= 0 ? r[iFirst] : '', iLast >= 0 ? r[iLast] : '']
            .join(' ')
            .trim()) || '',
    email: iEmail >= 0 ? (r[iEmail] || '').trim() : '',
    phone: iPhone >= 0 ? (r[iPhone] || '').trim() : '',
  }));
}

const STATUS_STYLE: Record<Status, string> = {
  draft: 'bg-slate-100 text-slate-600',
  scheduled: 'bg-amber-100 text-amber-700',
  sending: 'bg-blue-100 text-blue-700',
  completed: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-slate-100 text-slate-500',
  failed: 'bg-red-100 text-red-700',
};
const fmtDate = (d: string | null) =>
  d
    ? new Date(d).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '';
const pct = (n: number, d: number) =>
  d ? `${Math.round((n / d) * 100)}%` : '–';

async function readError(r: Response) {
  try {
    const j = await r.json();
    return j.error || `Request failed (${r.status})`;
  } catch {
    return `Request failed (${r.status})`;
  }
}

const input =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-100';
const label = 'block text-xs font-medium text-slate-600 mb-1';
const btn =
  'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50';
const btnPrimary = `${btn} bg-slate-900 text-white hover:bg-slate-800`;
const btnGhost = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;

function Notice({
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

// ── Email body editor ────────────────────────────────────────────────────────
function EmailEditor({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'visual' | 'html' | 'preview'>('visual');
  useEffect(() => {
    if (mode === 'visual' && ref.current && ref.current.innerHTML !== value)
      ref.current.innerHTML = value;
  }, [mode, value]);
  const cmd = (c: string, v?: string) => {
    ref.current?.focus();
    document.execCommand(c, false, v);
    onChange(ref.current?.innerHTML || '');
  };
  const tool =
    'rounded p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40';
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 px-2 py-1.5">
        {mode === 'visual' && (
          <>
            <button
              type="button"
              className={tool}
              title="Bold"
              disabled={disabled}
              onClick={() => cmd('bold')}
            >
              <Bold size={15} />
            </button>
            <button
              type="button"
              className={tool}
              title="Italic"
              disabled={disabled}
              onClick={() => cmd('italic')}
            >
              <Italic size={15} />
            </button>
            <button
              type="button"
              className={tool}
              title="Heading"
              disabled={disabled}
              onClick={() => cmd('formatBlock', 'h2')}
            >
              <Heading2 size={15} />
            </button>
            <button
              type="button"
              className={tool}
              title="Bulleted list"
              disabled={disabled}
              onClick={() => cmd('insertUnorderedList')}
            >
              <List size={15} />
            </button>
            <button
              type="button"
              className={tool}
              title="Link"
              disabled={disabled}
              onClick={() => {
                const url = window.prompt('Link address (https://…)');
                if (url && /^https?:\/\//i.test(url)) cmd('createLink', url);
              }}
            >
              <Link2 size={15} />
            </button>
            <select
              className="ml-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-600"
              value=""
              disabled={disabled}
              onChange={(e) =>
                e.target.value && cmd('insertText', `{{${e.target.value}}}`)
              }
              aria-label="Insert merge tag"
            >
              <option value="">Insert field…</option>
              {MERGE_TAGS.map((t) => (
                <option key={t} value={t}>
                  {t.replace('_', ' ')}
                </option>
              ))}
            </select>
          </>
        )}
        <div className="ml-auto flex gap-1">
          {(['visual', 'html', 'preview'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${mode === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {m === 'html' ? (
                <Code2 size={13} />
              ) : m === 'preview' ? (
                <Eye size={13} />
              ) : null}
              {m === 'visual' ? 'Write' : m === 'html' ? 'HTML' : 'Preview'}
            </button>
          ))}
        </div>
      </div>
      {mode === 'visual' && (
        <div
          ref={ref}
          contentEditable={!disabled}
          suppressContentEditableWarning
          onInput={() => onChange(ref.current?.innerHTML || '')}
          className="prose prose-sm min-h-[220px] max-w-none px-4 py-3 text-sm text-slate-800 focus:outline-none"
        />
      )}
      {mode === 'html' && (
        <textarea
          className="min-h-[220px] w-full resize-y rounded-b-lg px-4 py-3 font-mono text-xs text-slate-800 focus:outline-none"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      )}
      {mode === 'preview' && (
        <iframe
          title="Email preview"
          sandbox=""
          className="h-[360px] w-full rounded-b-lg bg-white"
          srcDoc={`<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:600px;margin:16px auto;padding:0 16px">${value.replace(/\{\{\s*first_name\s*(\|[^}]*)?\}\}/g, 'Sam').replace(/\{\{\s*name\s*(\|[^}]*)?\}\}/g, 'Sam Lee')}</div>`}
        />
      )}
    </div>
  );
}

// ── Campaign editor / report ─────────────────────────────────────────────────
function CampaignView({
  authFetch,
  id,
  brands,
  providers,
  canEdit,
  onBack,
  onOpenSmtp,
  onOpenTab,
  onOpen,
}: {
  authFetch: AuthFetch;
  id: string;
  onOpen: (id: string) => void;
  brands: Brand[];
  providers: SmsProvider[];
  canEdit: boolean;
  onBack: () => void;
  onOpenSmtp: () => void;
  onOpenTab: (t: Tab) => void;
}) {
  const [c, setC] = useState<Campaign | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [testTo, setTestTo] = useState('');
  const [when, setWhen] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [msgFilter, setMsgFilter] = useState('');

  const load = useCallback(async () => {
    const r = await authFetch(`/api/campaigns/${id}`);
    if (!r.ok) return setError(await readError(r));
    setC(await r.json());
    setDirty(false);
  }, [authFetch, id]);
  useEffect(() => {
    void load();
  }, [load]);

  const editable = Boolean(
    c && canEdit && ['draft', 'scheduled'].includes(c.status),
  );
  const sent = Boolean(c && !['draft', 'scheduled'].includes(c.status));

  // Live audience size (re-counted when the channel or filters change)
  const audienceQuery = useMemo(() => {
    if (!c || sent) return '';
    const q = new URLSearchParams({ channel: c.channel });
    if (c.audience.brandId) q.set('brandId', c.audience.brandId);
    if (c.audience.seenWithinDays)
      q.set('seenWithinDays', String(c.audience.seenWithinDays));
    if (c.audience.source) q.set('source', c.audience.source);
    return q.toString();
  }, [c, sent]);
  useEffect(() => {
    if (!audienceQuery) return;
    const t = setTimeout(async () => {
      const r = await authFetch(
        `/api/campaigns/audience/count?${audienceQuery}`,
      );
      if (r.ok) setCount((await r.json()).count);
    }, 250);
    return () => clearTimeout(t);
  }, [authFetch, audienceQuery]);

  // Report: messages, refreshed while sending
  const loadMessages = useCallback(async () => {
    const r = await authFetch(
      `/api/campaigns/${id}/messages${msgFilter ? `?status=${msgFilter}` : ''}`,
    );
    if (r.ok) setMessages(await r.json());
  }, [authFetch, id, msgFilter]);
  useEffect(() => {
    if (sent) void loadMessages();
  }, [sent, loadMessages]);
  useEffect(() => {
    if (c?.status !== 'sending' && c?.status !== 'scheduled') return;
    const t = setInterval(() => {
      void load();
      if (c?.status === 'sending') void loadMessages();
    }, 4000);
    return () => clearInterval(t);
  }, [c?.status, load, loadMessages]);

  const patch = (fields: Partial<Campaign>) => {
    setC((prev) => (prev ? { ...prev, ...fields } : prev));
    setDirty(true);
    setOk('');
  };

  const save = async () => {
    if (!c) return false;
    setBusy('save');
    setError('');
    const r = await authFetch(`/api/campaigns/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: c.name,
        subject: c.subject,
        preheader: c.preheader,
        from_name: c.from_name,
        body: c.body,
        sms_provider_id: c.sms_provider_id,
        audience: c.audience,
      }),
    });
    setBusy('');
    if (!r.ok) {
      setError(await readError(r));
      return false;
    }
    await load();
    return true;
  };

  const act = async (path: string, body?: object, msg?: string) => {
    if (dirty && !(await save())) return;
    setBusy(path);
    setError('');
    setOk('');
    const r = await authFetch(`/api/campaigns/${id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    setBusy('');
    if (!r.ok) return setError(await readError(r));
    if (msg) setOk(msg);
    if (path !== 'test') await load();
  };

  if (!c)
    return (
      <div className="p-6">
        {error ? (
          <Notice kind="error">{error}</Notice>
        ) : (
          <p className="text-sm text-slate-500">Loading…</p>
        )}
      </div>
    );

  const parts = c.channel === 'sms' ? smsParts(c.body) : null;
  const provider =
    providers.find((p) => p.id === c.sms_provider_id) ||
    providers.find((p) => p.is_default);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="oc-icon-btn p-2"
          aria-label="Back to campaigns"
        >
          <ArrowLeft size={18} />
        </button>
        {c.channel === 'email' ? (
          <Mail size={18} className="text-slate-500" />
        ) : (
          <Smartphone size={18} className="text-slate-500" />
        )}
        <input
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 hover:border-slate-200 focus:border-amber-400 focus:outline-none disabled:hover:border-transparent"
          value={c.name}
          disabled={!editable}
          onChange={(e) => patch({ name: e.target.value })}
          aria-label="Campaign name"
        />
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[c.status]}`}
        >
          {c.status}
        </span>
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}
      {c.status === 'scheduled' && c.scheduled_at && (
        <Notice kind="info">
          Scheduled for {fmtDate(c.scheduled_at)}. You can still edit it, or
          stop it to return it to draft.
        </Notice>
      )}

      {sent ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ['Recipients', c.total],
              ['Sent', c.sent, pct(c.sent, c.total)],
              ['Failed', c.failed, pct(c.failed, c.total)],
              ['Skipped', c.skipped],
              ['Unsubscribed', c.unsubscribed, pct(c.unsubscribed, c.sent)],
            ].map(([k, v, p]) => (
              <div
                key={String(k)}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <p className="text-xs text-slate-500">{k}</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">
                  {v}
                </p>
                {p && <p className="text-xs text-slate-400">{p}</p>}
              </div>
            ))}
          </div>
          {c.status === 'sending' && (
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full bg-blue-500 transition-all"
                style={{
                  width:
                    pct(c.sent + c.failed + c.skipped, c.total) === '–'
                      ? '0%'
                      : pct(c.sent + c.failed + c.skipped, c.total),
                }}
              />
            </div>
          )}
          {c.last_error && <Notice kind="error">{c.last_error}</Notice>}
          <div className="flex flex-wrap gap-2">
            {canEdit && c.status === 'sending' && (
              <button
                type="button"
                className={btnGhost}
                disabled={!!busy}
                onClick={() => act('cancel', {}, 'Sending stopped.')}
              >
                <X size={15} /> Stop sending
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className={btnGhost}
                disabled={!!busy}
                onClick={async () => {
                  const r = await authFetch(`/api/campaigns/${id}/duplicate`, {
                    method: 'POST',
                  });
                  if (r.ok) onOpen((await r.json()).id);
                  else setError(await readError(r));
                }}
              >
                <Copy size={15} /> Duplicate
              </button>
            )}
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                void load();
                void loadMessages();
              }}
            >
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-800">
                Recipients
              </h3>
              <select
                className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                value={msgFilter}
                onChange={(e) => setMsgFilter(e.target.value)}
                aria-label="Filter recipients"
              >
                <option value="">All</option>
                <option value="sent">Sent</option>
                <option value="failed">Failed</option>
                <option value="skipped">Skipped</option>
                <option value="queued">Waiting</option>
              </select>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Contact</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {messages.map((m) => (
                    <tr key={m.id} className="border-t border-slate-100">
                      <td className="px-4 py-2">
                        <div className="text-slate-800">
                          {m.display_name || m.address}
                        </div>
                        {m.display_name && (
                          <div className="text-xs text-slate-400">
                            {m.address}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2 capitalize text-slate-600">
                        {m.unsubscribed_at
                          ? 'Unsubscribed'
                          : m.status === 'queued'
                            ? 'Waiting'
                            : m.status}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-500">
                        {m.error || fmtDate(m.sent_at)}
                      </td>
                    </tr>
                  ))}
                  {!messages.length && (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-4 py-6 text-center text-sm text-slate-400"
                      >
                        No recipients here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            {c.channel === 'email' ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={label} htmlFor="c-from">
                      From name
                    </label>
                    <input
                      id="c-from"
                      className={input}
                      value={c.from_name}
                      disabled={!editable}
                      placeholder="Your business"
                      onChange={(e) => patch({ from_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={label} htmlFor="c-pre">
                      Preview text
                    </label>
                    <input
                      id="c-pre"
                      className={input}
                      value={c.preheader}
                      disabled={!editable}
                      placeholder="Shown after the subject in the inbox"
                      onChange={(e) => patch({ preheader: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <label className={label} htmlFor="c-subj">
                    Subject
                  </label>
                  <input
                    id="c-subj"
                    className={input}
                    value={c.subject}
                    disabled={!editable}
                    placeholder="e.g. {{first_name|Hi}}, our December offer"
                    onChange={(e) => patch({ subject: e.target.value })}
                  />
                </div>
                <div>
                  <span className={label}>Message</span>
                  <EmailEditor
                    value={c.body}
                    disabled={!editable}
                    onChange={(v) => patch({ body: v })}
                  />
                  <p className="mt-1 text-xs text-slate-400">
                    An unsubscribe link and your business address are added to
                    the footer automatically.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className={label} htmlFor="c-prov">
                    Send through
                  </label>
                  {providers.length ? (
                    <select
                      id="c-prov"
                      className={input}
                      value={c.sms_provider_id || ''}
                      disabled={!editable}
                      onChange={(e) =>
                        patch({ sms_provider_id: e.target.value || null })
                      }
                    >
                      <option value="">
                        Default (
                        {providers.find((p) => p.is_default)?.label ||
                          providers[0].label}
                        )
                      </option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} · {p.from_number || 'no sender'}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Notice kind="info">
                      No SMS provider yet.{' '}
                      <button
                        type="button"
                        className="font-medium underline"
                        onClick={() => onOpenTab('providers')}
                      >
                        Connect one
                      </button>
                      .
                    </Notice>
                  )}
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className={label} htmlFor="c-sms">
                      Message
                    </label>
                    <select
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-600"
                      value=""
                      disabled={!editable}
                      onChange={(e) =>
                        e.target.value &&
                        patch({ body: `${c.body}{{${e.target.value}}}` })
                      }
                      aria-label="Insert merge tag"
                    >
                      <option value="">Insert field…</option>
                      {MERGE_TAGS.map((t) => (
                        <option key={t} value={t}>
                          {t.replace('_', ' ')}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    id="c-sms"
                    className={`${input} min-h-[140px]`}
                    value={c.body}
                    disabled={!editable}
                    placeholder="Hi {{first_name|there}}, …"
                    onChange={(e) => patch({ body: e.target.value })}
                  />
                  {parts && (
                    <p className="mt-1 text-xs text-slate-500">
                      {parts.length} characters · {parts.parts}{' '}
                      {parts.parts === 1 ? 'part' : 'parts'}
                      {parts.unicode &&
                        ' · Unicode (Urdu or emoji: 70 characters per part)'}{' '}
                      · the opt-out line is added after this
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-semibold text-slate-800">Audience</h3>
              <div>
                <label className={label} htmlFor="a-brand">
                  Brand
                </label>
                <select
                  id="a-brand"
                  className={input}
                  value={c.audience.brandId || ''}
                  disabled={!editable}
                  onChange={(e) =>
                    patch({
                      audience: {
                        ...c.audience,
                        brandId: e.target.value || undefined,
                      },
                    })
                  }
                >
                  <option value="">All brands</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.brand_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="a-seen">
                  Last active
                </label>
                <select
                  id="a-seen"
                  className={input}
                  value={c.audience.seenWithinDays || ''}
                  disabled={!editable}
                  onChange={(e) =>
                    patch({
                      audience: {
                        ...c.audience,
                        seenWithinDays: Number(e.target.value) || undefined,
                      },
                    })
                  }
                >
                  <option value="">Any time</option>
                  <option value="7">In the last 7 days</option>
                  <option value="30">In the last 30 days</option>
                  <option value="90">In the last 90 days</option>
                  <option value="365">In the last year</option>
                </select>
              </div>
              <div>
                <label className={label} htmlFor="a-src">
                  Contacts from
                </label>
                <select
                  id="a-src"
                  className={input}
                  value={c.audience.source || ''}
                  disabled={!editable}
                  onChange={(e) =>
                    patch({
                      audience: {
                        ...c.audience,
                        source: (e.target.value ||
                          undefined) as Audience['source'],
                      },
                    })
                  }
                >
                  <option value="">Everywhere</option>
                  <option value="widget">Chat widget</option>
                  <option value="import">Imported lists</option>
                </select>
              </div>
              <p className="text-sm text-slate-700">
                <strong>{count ?? '…'}</strong>{' '}
                {c.channel === 'email'
                  ? 'subscribed email addresses'
                  : 'subscribed phone numbers'}
              </p>
              <button
                type="button"
                className="text-xs font-medium text-amber-700 hover:underline"
                onClick={() => onOpenTab('import')}
              >
                Import contacts
              </button>
            </div>

            {editable && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-sm font-semibold text-slate-800">Send</h3>
                {!!c.problems?.length && (
                  <ul className="space-y-1 text-xs text-amber-800">
                    {c.problems.map((p) => (
                      <li key={p} className="flex gap-1.5">
                        <span aria-hidden>•</span>
                        <span>
                          {p}
                          {p.includes('SMTP') && (
                            <>
                              {' '}
                              —{' '}
                              <button
                                type="button"
                                className="underline"
                                onClick={onOpenSmtp}
                              >
                                open Email / SMTP
                              </button>
                            </>
                          )}
                          {p.includes('postal address') && (
                            <>
                              {' '}
                              —{' '}
                              <button
                                type="button"
                                className="underline"
                                onClick={() => onOpenTab('settings')}
                              >
                                open settings
                              </button>
                            </>
                          )}
                          {p.includes('SMS provider') && (
                            <>
                              {' '}
                              —{' '}
                              <button
                                type="button"
                                className="underline"
                                onClick={() => onOpenTab('providers')}
                              >
                                connect one
                              </button>
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex gap-2">
                  <input
                    className={input}
                    value={testTo}
                    placeholder={
                      c.channel === 'email' ? 'you@example.com' : '+92300…'
                    }
                    onChange={(e) => setTestTo(e.target.value)}
                    aria-label="Send a test to"
                  />
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={!!busy || !testTo}
                    onClick={() =>
                      act('test', { to: testTo }, `Test sent to ${testTo}.`)
                    }
                  >
                    Test
                  </button>
                </div>
                {c.channel === 'sms' && provider && (
                  <p className="text-xs text-slate-400">
                    Through {provider.label}. SMS providers charge per part.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={!dirty || !!busy}
                    onClick={() => void save()}
                  >
                    <Check size={15} />{' '}
                    {busy === 'save'
                      ? 'Saving…'
                      : dirty
                        ? 'Save draft'
                        : 'Saved'}
                  </button>
                  {c.status === 'scheduled' ? (
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={!!busy}
                      onClick={() =>
                        act(
                          'cancel',
                          {},
                          'Schedule removed; the campaign is a draft again.',
                        )
                      }
                    >
                      <X size={15} /> Unschedule
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={!!busy}
                      onClick={() => setScheduling((v) => !v)}
                    >
                      <CalendarClock size={15} /> Schedule
                    </button>
                  )}
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={!!busy || !count}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Send "${c.name}" to ${count} ${c.channel === 'email' ? 'email addresses' : 'phone numbers'} now?`,
                        )
                      )
                        void act('send', {}, 'Sending started.');
                    }}
                  >
                    <Send size={15} /> Send now
                  </button>
                </div>
                {scheduling && c.status !== 'scheduled' && (
                  <div className="flex gap-2">
                    <input
                      type="datetime-local"
                      className={input}
                      value={when}
                      onChange={(e) => setWhen(e.target.value)}
                      aria-label="Send at"
                    />
                    <button
                      type="button"
                      className={btnPrimary}
                      disabled={!when || !!busy}
                      onClick={() => {
                        setScheduling(false);
                        void act(
                          'send',
                          { scheduledAt: new Date(when).toISOString() },
                          'Campaign scheduled.',
                        );
                      }}
                    >
                      Set
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── SMS providers ────────────────────────────────────────────────────────────
function ProvidersTab({
  authFetch,
  canEdit,
  providers,
  types,
  reload,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  providers: SmsProvider[];
  types: ProviderType[];
  reload: () => void;
}) {
  const [editing, setEditing] = useState<{
    id?: string;
    provider: string;
    label: string;
    from_number: string;
    is_default: boolean;
    credentials: Record<string, string>;
  } | null>(null);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [testTo, setTestTo] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const type = types.find((t) => t.key === editing?.provider);

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError('');
    const r = await authFetch(
      editing.id
        ? `/api/campaigns/sms-providers/${editing.id}`
        : '/api/campaigns/sms-providers',
      {
        method: editing.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing),
      },
    );
    setBusy(false);
    if (!r.ok) return setError(await readError(r));
    setEditing(null);
    setOk('SMS provider saved.');
    reload();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="text-base font-semibold text-slate-900">
            SMS providers
          </h2>
          <p className="text-sm text-slate-500">
            Connect the account your text messages are sent from. Your keys are
            stored encrypted.
          </p>
        </div>
        {canEdit && !editing && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => {
              setOk('');
              setEditing({
                provider: types[0]?.key || 'twilio',
                label: '',
                from_number: '',
                is_default: !providers.length,
                credentials: {},
              });
            }}
          >
            <Plus size={15} /> Connect provider
          </button>
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}

      {editing && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="p-type">
                Provider
              </label>
              <select
                id="p-type"
                className={input}
                value={editing.provider}
                disabled={!!editing.id}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    provider: e.target.value,
                    credentials: {},
                  })
                }
              >
                {types.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="p-label">
                Name in OmniCore
              </label>
              <input
                id="p-label"
                className={input}
                value={editing.label}
                placeholder={type?.label}
                onChange={(e) =>
                  setEditing({ ...editing, label: e.target.value })
                }
              />
            </div>
            <div>
              <label className={label} htmlFor="p-from">
                Sender number or sender ID
              </label>
              <input
                id="p-from"
                className={input}
                value={editing.from_number}
                placeholder="+15550001111 or BRAND"
                onChange={(e) =>
                  setEditing({ ...editing, from_number: e.target.value })
                }
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {type?.fields.map((f) => (
              <div key={f.key} className={f.multiline ? 'sm:col-span-2' : ''}>
                <label className={label} htmlFor={`f-${f.key}`}>
                  {f.label}
                  {f.required && ' *'}
                </label>
                {f.multiline ? (
                  <textarea
                    id={`f-${f.key}`}
                    className={`${input} min-h-[80px] font-mono text-xs`}
                    value={editing.credentials[f.key] ?? ''}
                    placeholder={f.placeholder}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        credentials: {
                          ...editing.credentials,
                          [f.key]: e.target.value,
                        },
                      })
                    }
                  />
                ) : (
                  <input
                    id={`f-${f.key}`}
                    type={f.secret ? 'password' : 'text'}
                    autoComplete="off"
                    className={input}
                    value={editing.credentials[f.key] ?? ''}
                    placeholder={f.placeholder}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        credentials: {
                          ...editing.credentials,
                          [f.key]: e.target.value,
                        },
                      })
                    }
                  />
                )}
                {f.help && (
                  <p className="mt-1 text-xs text-slate-400">{f.help}</p>
                )}
              </div>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={editing.is_default}
              onChange={(e) =>
                setEditing({ ...editing, is_default: e.target.checked })
              }
            />{' '}
            Use by default
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className={btnPrimary}
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                setEditing(null);
                setError('');
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {providers.map((p) => (
          <div
            key={p.id}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquareText size={18} className="text-slate-500" />
              <span className="font-medium text-slate-900">{p.label}</span>
              <span className="text-sm text-slate-500">
                {types.find((t) => t.key === p.provider)?.label} ·{' '}
                {p.from_number || 'no sender set'}
              </span>
              {p.is_default && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                  Default
                </span>
              )}
              {canEdit && (
                <div className="ml-auto flex gap-1">
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() => {
                      setOk('');
                      setEditing({
                        id: p.id,
                        provider: p.provider,
                        label: p.label,
                        from_number: p.from_number,
                        is_default: p.is_default,
                        credentials: { ...p.settings },
                      });
                    }}
                  >
                    <Settings2 size={15} /> Edit
                  </button>
                  <button
                    type="button"
                    className={btnGhost}
                    aria-label={`Remove ${p.label}`}
                    onClick={async () => {
                      if (!window.confirm(`Remove ${p.label}?`)) return;
                      const r = await authFetch(
                        `/api/campaigns/sms-providers/${p.id}`,
                        { method: 'DELETE' },
                      );
                      if (!r.ok) setError(await readError(r));
                      reload();
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              )}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <p className="text-xs text-slate-500">
                  Inbound webhook (for STOP replies)
                </p>
                <div className="mt-1 flex gap-1">
                  <code className="min-w-0 flex-1 truncate rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-700">
                    {p.inbound_url}
                  </code>
                  <button
                    type="button"
                    className="oc-icon-btn p-1.5"
                    aria-label="Copy webhook URL"
                    onClick={() =>
                      void navigator.clipboard?.writeText(p.inbound_url)
                    }
                  >
                    <Copy size={14} />
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Paste this as the incoming message URL in your provider so
                  people who reply STOP are unsubscribed.
                </p>
              </div>
              {canEdit && (
                <div>
                  <p className="text-xs text-slate-500">Send a test message</p>
                  <div className="mt-1 flex gap-1">
                    <input
                      className={input}
                      placeholder="+92300…"
                      value={testTo[p.id] || ''}
                      onChange={(e) =>
                        setTestTo({ ...testTo, [p.id]: e.target.value })
                      }
                      aria-label={`Test number for ${p.label}`}
                    />
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={!testTo[p.id]}
                      onClick={async () => {
                        setError('');
                        setOk('');
                        const r = await authFetch(
                          `/api/campaigns/sms-providers/${p.id}/test`,
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ to: testTo[p.id] }),
                          },
                        );
                        if (r.ok) setOk(`Test sent to ${(await r.json()).to}.`);
                        else setError(await readError(r));
                      }}
                    >
                      Test
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
        {!providers.length && !editing && (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            Twilio, Vonage, Plivo, Telnyx and MessageBird are built in. For
            Pakistani and other local SMS services, choose the custom HTTP
            gateway and paste the request format from their documentation.
          </div>
        )}
      </div>
    </div>
  );
}

// ── Settings and import ──────────────────────────────────────────────────────
function SettingsTab({
  authFetch,
  canEdit,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
}) {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  useEffect(() => {
    void authFetch('/api/campaigns/settings').then(
      async (r) => r.ok && setS(await r.json()),
    );
  }, [authFetch]);
  if (!s) return <p className="p-6 text-sm text-slate-500">Loading…</p>;
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <h2 className="text-base font-semibold text-slate-900">
        Campaign settings
      </h2>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div>
          <label className={label} htmlFor="s-addr">
            Business postal address
          </label>
          <textarea
            id="s-addr"
            className={`${input} min-h-[70px]`}
            value={s.footer_address}
            disabled={!canEdit}
            placeholder="Acme Ltd, 1 Main Street, Lahore, Pakistan"
            onChange={(e) => setS({ ...s, footer_address: e.target.value })}
          />
          <p className="mt-1 text-xs text-slate-400">
            Shown in every marketing email&apos;s footer. Anti-spam laws (such
            as CAN-SPAM) require it.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="s-cc">
              Default country code
            </label>
            <input
              id="s-cc"
              className={input}
              value={s.default_country_code}
              disabled={!canEdit}
              placeholder="+92"
              onChange={(e) =>
                setS({ ...s, default_country_code: e.target.value })
              }
            />
            <p className="mt-1 text-xs text-slate-400">
              Used for numbers saved without one, e.g. 0300 1234567.
            </p>
          </div>
          <div>
            <label className={label} htmlFor="s-stop">
              SMS opt-out line
            </label>
            <input
              id="s-stop"
              className={input}
              value={s.sms_opt_out_text}
              disabled={!canEdit}
              onChange={(e) => setS({ ...s, sms_opt_out_text: e.target.value })}
            />
            <p className="mt-1 text-xs text-slate-400">
              Added to each SMS unless your message already mentions STOP. Leave
              empty to turn off.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              const r = await authFetch('/api/campaigns/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(s),
              });
              if (r.ok) {
                setS(await r.json());
                setMsg({ kind: 'ok', text: 'Settings saved.' });
              } else setMsg({ kind: 'error', text: await readError(r) });
            }}
          >
            Save settings
          </button>
        )}
      </div>
    </div>
  );
}

function ImportTab({
  authFetch,
  brands,
  canEdit,
}: {
  authFetch: AuthFetch;
  brands: Brand[];
  canEdit: boolean;
}) {
  const [rows, setRows] = useState<
    { name: string; email: string; phone: string }[]
  >([]);
  const [brandId, setBrandId] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!brandId && brands[0]) setBrandId(brands[0].id);
  }, [brands, brandId]);
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-base font-semibold text-slate-900">
          Import contacts
        </h2>
        <p className="text-sm text-slate-500">
          Upload a CSV with columns such as name, email and phone. Contacts that
          already exist (same email or phone) are updated.
        </p>
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Notice kind="info">
        Only import people who agreed to hear from you. Sending to bought lists
        breaks anti-spam rules and gets email and SMS accounts suspended.
      </Notice>
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="i-brand">
              Add to brand
            </label>
            <select
              id="i-brand"
              className={input}
              value={brandId}
              disabled={!canEdit}
              onChange={(e) => setBrandId(e.target.value)}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.brand_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="i-file">
              CSV file
            </label>
            <input
              id="i-file"
              type="file"
              accept=".csv,text/csv"
              disabled={!canEdit}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:text-slate-700"
              onChange={async (e) => {
                setMsg(null);
                const f = e.target.files?.[0];
                if (!f) return;
                const parsed = parseContactsCsv(await f.text()).filter(
                  (r) => r.email || r.phone,
                );
                setRows(parsed);
                if (!parsed.length)
                  setMsg({
                    kind: 'error',
                    text: 'No rows with an email or phone column were found.',
                  });
              }}
            />
          </div>
        </div>
        {!!rows.length && (
          <>
            <div className="max-h-64 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Email</th>
                    <th className="px-3 py-2 font-medium">Phone</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 50).map((r, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-3 py-1.5">{r.name}</td>
                      <td className="px-3 py-1.5">{r.email}</td>
                      <td className="px-3 py-1.5">{r.phone}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              {rows.length} rows{rows.length > 50 && ', showing the first 50'}.
            </p>
            <button
              type="button"
              className={btnPrimary}
              disabled={busy || !brandId}
              onClick={async () => {
                setBusy(true);
                const r = await authFetch('/api/campaigns/contacts/import', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ brandId, rows }),
                });
                setBusy(false);
                if (!r.ok)
                  return setMsg({ kind: 'error', text: await readError(r) });
                const res = await r.json();
                setRows([]);
                setMsg({
                  kind: 'ok',
                  text: `Imported: ${res.created} new, ${res.updated} updated, ${res.skipped} skipped (no valid email or phone).`,
                });
              }}
            >
              <Upload size={15} />{' '}
              {busy ? 'Importing…' : `Import ${rows.length} contacts`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────
type Tab = 'campaigns' | 'providers' | 'import' | 'settings';

export function CampaignsSection({
  authFetch,
  tenantId,
  canEdit,
  onOpenSmtp,
}: {
  authFetch: AuthFetch;
  tenantId: string;
  canEdit: boolean;
  onOpenSmtp: () => void;
}) {
  const [tab, setTab] = useState<Tab>('campaigns');
  const [openId, setOpenId] = useState<string | null>(null);
  const [list, setList] = useState<Campaign[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [providers, setProviders] = useState<SmsProvider[]>([]);
  const [types, setTypes] = useState<ProviderType[]>([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const loadList = useCallback(async () => {
    const r = await authFetch('/api/campaigns');
    if (r.ok) setList(await r.json());
    else setError(await readError(r));
  }, [authFetch]);
  const loadProviders = useCallback(async () => {
    const r = await authFetch('/api/campaigns/sms-providers');
    if (r.ok) setProviders(await r.json());
  }, [authFetch]);
  useEffect(() => {
    void loadList();
    void loadProviders();
    void authFetch('/api/campaigns/sms-providers/catalog').then(
      async (r) => r.ok && setTypes((await r.json()).providers),
    );
  }, [authFetch, loadList, loadProviders]);
  useEffect(() => {
    if (!tenantId) return;
    void authFetch(`/api/tenants/${tenantId}/brands`).then(async (r) => {
      if (!r.ok) return;
      const j = await r.json();
      setBrands(Array.isArray(j) ? j : j.brands || []);
    });
  }, [authFetch, tenantId]);

  const create = async (channel: Channel) => {
    setCreating(false);
    const r = await authFetch('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel,
        name: channel === 'email' ? 'New email campaign' : 'New SMS campaign',
      }),
    });
    if (!r.ok) return setError(await readError(r));
    const c = await r.json();
    setOpenId(c.id);
  };

  const totals = useMemo(() => {
    const done = list.filter(
      (c) => c.status === 'completed' || c.status === 'sending',
    );
    return {
      campaigns: list.length,
      sent: done.reduce((a, c) => a + c.sent, 0),
    };
  }, [list]);

  const openTab = (t: Tab) => {
    setOpenId(null);
    setTab(t);
    if (t === 'campaigns') void loadList();
  };

  if (openId)
    return (
      <div className="h-full w-full min-w-0 flex-1 overflow-auto">
        <CampaignView
          key={openId}
          authFetch={authFetch}
          id={openId}
          brands={brands}
          providers={providers}
          canEdit={canEdit}
          onBack={() => openTab('campaigns')}
          onOpenSmtp={onOpenSmtp}
          onOpenTab={openTab}
          onOpen={setOpenId}
        />
      </div>
    );

  return (
    <div className="h-full w-full min-w-0 flex-1 overflow-auto">
      <div className="border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="mx-auto flex max-w-5xl gap-1 overflow-x-auto">
          {(
            [
              ['campaigns', 'Campaigns'],
              ['providers', 'SMS providers'],
              ['import', 'Import contacts'],
              ['settings', 'Settings'],
            ] as [Tab, string][]
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => openTab(k)}
              className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${tab === k ? 'border-amber-500 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {tab === 'providers' && (
        <ProvidersTab
          authFetch={authFetch}
          canEdit={canEdit}
          providers={providers}
          types={types}
          reload={loadProviders}
        />
      )}
      {tab === 'settings' && (
        <SettingsTab authFetch={authFetch} canEdit={canEdit} />
      )}
      {tab === 'import' && (
        <ImportTab authFetch={authFetch} brands={brands} canEdit={canEdit} />
      )}
      {tab === 'campaigns' && (
        <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-3">
            <div className="mr-auto">
              <h2 className="text-base font-semibold text-slate-900">
                Campaigns
              </h2>
              <p className="text-sm text-slate-500">
                {totals.campaigns} campaigns · {totals.sent.toLocaleString()}{' '}
                messages sent
              </p>
            </div>
            {canEdit && (
              <div className="relative">
                <button
                  type="button"
                  className={btnPrimary}
                  onClick={() => setCreating((v) => !v)}
                >
                  <Plus size={15} /> New campaign
                </button>
                {creating && (
                  <div className="oc-popover absolute right-0 z-10 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
                    <button
                      type="button"
                      className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-slate-50"
                      onClick={() => void create('email')}
                    >
                      <Mail size={18} className="mt-0.5 text-slate-500" />
                      <span>
                        <span className="block text-sm font-medium text-slate-900">
                          Email
                        </span>
                        <span className="text-xs text-slate-500">
                          Newsletter or offer, sent through your SMTP
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-slate-50"
                      onClick={() => void create('sms')}
                    >
                      <Smartphone size={18} className="mt-0.5 text-slate-500" />
                      <span>
                        <span className="block text-sm font-medium text-slate-900">
                          SMS
                        </span>
                        <span className="text-xs text-slate-500">
                          Text message through your SMS provider
                        </span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {list.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Campaign</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">Sent</th>
                      <th className="hidden px-4 py-2.5 font-medium sm:table-cell">
                        Failed
                      </th>
                      <th className="hidden px-4 py-2.5 font-medium sm:table-cell">
                        Unsubscribed
                      </th>
                      <th className="hidden px-4 py-2.5 font-medium md:table-cell">
                        Date
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((c) => (
                      <tr
                        key={c.id}
                        className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
                        onClick={() => setOpenId(c.id)}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {c.channel === 'email' ? (
                              <Mail
                                size={15}
                                className="shrink-0 text-slate-400"
                              />
                            ) : (
                              <Smartphone
                                size={15}
                                className="shrink-0 text-slate-400"
                              />
                            )}
                            <span className="font-medium text-slate-900">
                              {c.name}
                            </span>
                          </div>
                          {c.subject && (
                            <div className="ml-6 truncate text-xs text-slate-500">
                              {c.subject}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[c.status]}`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {c.total ? `${c.sent}/${c.total}` : '–'}
                        </td>
                        <td className="hidden px-4 py-3 text-slate-700 sm:table-cell">
                          {c.failed || '–'}
                        </td>
                        <td className="hidden px-4 py-3 text-slate-700 sm:table-cell">
                          {c.unsubscribed || '–'}
                        </td>
                        <td className="hidden px-4 py-3 text-xs text-slate-500 md:table-cell">
                          {fmtDate(
                            c.completed_at || c.scheduled_at || c.created_at,
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-10 text-center">
                <p className="text-sm font-medium text-slate-800">
                  No campaigns yet
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Send an email newsletter or an SMS offer to your contacts.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
