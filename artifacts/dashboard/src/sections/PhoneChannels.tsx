import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Clock,
  Copy,
  MessageSquarePlus,
  Plus,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  api,
  btnGhost,
  btnPrimary,
  Field,
  input,
  Modal,
  Notice,
  type AuthFetch,
} from './pos/shared';

// ─── Shared helpers ─────────────────────────────────────────────────────────────
export type DeliveryStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | null
  | undefined;

/** "Sent", "Delivered", "Read" or the failure reason, under an agent's SMS / WhatsApp reply. */
export function DeliveryBadge({
  status,
  error,
}: {
  status: DeliveryStatus;
  error?: string | null;
}) {
  if (!status) return null;
  if (status === 'failed')
    return (
      <span
        className="flex items-center gap-0.5 text-[10px] font-medium text-red-600"
        title={error || undefined}
      >
        <AlertTriangle size={10} /> Not delivered{error ? `: ${error}` : ''}
      </span>
    );
  const map = {
    queued: {
      icon: <Clock size={10} />,
      text: 'Sending…',
      cls: 'text-slate-400',
    },
    sent: { icon: <Check size={10} />, text: 'Sent', cls: 'text-slate-400' },
    delivered: {
      icon: <CheckCheck size={10} />,
      text: 'Delivered',
      cls: 'text-slate-500',
    },
    read: { icon: <CheckCheck size={10} />, text: 'Read', cls: 'text-sky-500' },
  } as const;
  const m = map[status];
  return (
    <span className={`flex items-center gap-0.5 text-[10px] ${m.cls}`}>
      {m.icon} {m.text}
    </span>
  );
}

/** Time left in WhatsApp's 24-hour reply window, e.g. "5h 12m". */
export function windowLeft(
  closesAt: string | null | undefined,
  now = Date.now(),
) {
  if (!closesAt) return null;
  const ms = new Date(closesAt).getTime() - now;
  if (ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** Counts {{1}}, {{2}}… in a template body. */
export function templateParams(body: string) {
  return new Set(body.match(/\{\{\d+\}\}/g) || []).size;
}

interface Template {
  name: string;
  language: string;
  category: string;
  body: string;
  params: number;
}
interface PhoneConv {
  id: string;
  channel: string;
  channel_kind?: string | null;
  contact_address?: string | null;
  last_inbound_at?: string | null;
}

// ─── Bar above the reply box ────────────────────────────────────────────────────
/** Messenger / Instagram: normal replies for 24 hours, "human agent" follow-ups up to 7 days. */
export function metaWindow(
  lastInboundAt: string | null | undefined,
  now = Date.now(),
) {
  const last = lastInboundAt ? new Date(lastInboundAt).getTime() : 0;
  if (!last || now - last > 7 * 24 * 3_600_000) return 'closed' as const;
  return now - last > 24 * 3_600_000
    ? ('human_agent' as const)
    : ('open' as const);
}

function MetaWindowBar({ conv }: { conv: PhoneConv }) {
  const name = conv.channel === 'instagram' ? 'Instagram' : 'Messenger';
  const state = metaWindow(conv.last_inbound_at);
  const left = windowLeft(
    conv.last_inbound_at
      ? new Date(
          new Date(conv.last_inbound_at).getTime() + 24 * 3_600_000,
        ).toISOString()
      : null,
  );
  const cls =
    state === 'closed'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-slate-200 bg-white text-slate-500';
  return (
    <div
      className={`flex flex-wrap items-center gap-2 border-t px-4 py-2 text-xs ${cls}`}
    >
      <span className="font-medium">{name}</span>
      {state === 'open' && <span>· Reply freely for another {left}.</span>}
      {state === 'human_agent' && (
        <span>
          · More than 24 hours since their last message: replies are sent as a
          human-agent follow-up (allowed for 7 days, if your Meta app has that
          permission).
        </span>
      )}
      {state === 'closed' && (
        <span>
          · More than 7 days since their last message, so {name} won’t deliver a
          reply until they write again.
        </span>
      )}
    </div>
  );
}

export function PhoneChannelBar({
  conv,
  authFetch,
}: {
  conv: PhoneConv;
  authFetch: AuthFetch;
}) {
  const [, tick] = useState(0);
  const [templates, setTemplates] = useState(false);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  if (conv.channel === 'messenger' || conv.channel === 'instagram')
    return <MetaWindowBar conv={conv} />;
  if (conv.channel !== 'sms' && conv.channel !== 'whatsapp') return null;
  const to = conv.contact_address || 'the customer';
  if (conv.channel === 'sms')
    return (
      <div className="flex items-center gap-2 border-t border-slate-200 bg-white px-4 py-2 text-xs text-slate-500">
        <Smartphone size={13} /> Replies are sent as SMS to{' '}
        <span className="font-medium text-slate-700">{to}</span>. Formatting and
        images become plain text and links.
      </div>
    );
  const closesAt = conv.last_inbound_at
    ? new Date(
        new Date(conv.last_inbound_at).getTime() + 24 * 3_600_000,
      ).toISOString()
    : null;
  const left = windowLeft(closesAt);
  const canTemplate = conv.channel_kind === 'whatsapp_cloud';
  return (
    <>
      <div
        className={`flex flex-wrap items-center gap-2 border-t px-4 py-2 text-xs ${left ? 'border-slate-200 bg-white text-slate-500' : 'border-amber-200 bg-amber-50 text-amber-800'}`}
      >
        <span className="font-medium">WhatsApp · {to}</span>
        {left ? (
          <span>· You can reply freely for another {left}.</span>
        ) : (
          <span>
            · More than 24 hours since the customer’s last message, so WhatsApp
            only allows an approved template.
            {!canTemplate &&
              ' Templates need a WhatsApp Cloud number, or wait for the customer to write again.'}
          </span>
        )}
        {canTemplate && (
          <button
            type="button"
            className={`${btnGhost} ml-auto py-1 text-xs`}
            onClick={() => setTemplates(true)}
          >
            Send template
          </button>
        )}
      </div>
      {templates && (
        <TemplateModal
          authFetch={authFetch}
          conversationId={conv.id}
          onClose={() => setTemplates(false)}
        />
      )}
    </>
  );
}

function TemplateModal({
  authFetch,
  conversationId,
  onClose,
}: {
  authFetch: AuthFetch;
  conversationId: string;
  onClose: () => void;
}) {
  const [list, setList] = useState<Template[] | null>(null);
  const [pick, setPick] = useState<Template | null>(null);
  const [params, setParams] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Template[]>(
      authFetch,
      `/api/channels/conversations/${conversationId}/whatsapp-templates`,
    )
      .then(setList)
      .catch((e) => setError((e as Error).message));
  }, [authFetch, conversationId]);
  const preview = pick
    ? pick.body.replace(
        /\{\{(\d+)\}\}/g,
        (all, n) => params[Number(n) - 1] || all,
      )
    : '';
  return (
    <Modal title="Send a WhatsApp template" onClose={onClose}>
      <div className="space-y-3">
        {!list && !error && (
          <p className="text-sm text-slate-500">Loading approved templates…</p>
        )}
        {list && !list.length && (
          <Notice kind="info">
            No approved templates yet. Create one in WhatsApp Manager, then come
            back.
          </Notice>
        )}
        {list && list.length > 0 && (
          <Field id="tpl" title="Template">
            <select
              id="tpl"
              className={input}
              value={pick ? `${pick.name}|${pick.language}` : ''}
              onChange={(e) => {
                const t =
                  list.find(
                    (x) => `${x.name}|${x.language}` === e.target.value,
                  ) || null;
                setPick(t);
                setParams(Array.from({ length: t?.params || 0 }, () => ''));
              }}
            >
              <option value="">Choose…</option>
              {list.map((t) => (
                <option
                  key={`${t.name}|${t.language}`}
                  value={`${t.name}|${t.language}`}
                >
                  {t.name} ({t.language})
                </option>
              ))}
            </select>
          </Field>
        )}
        {pick &&
          params.map((p, i) => (
            <Field key={i} id={`tp-${i}`} title={`Field {{${i + 1}}}`}>
              <input
                id={`tp-${i}`}
                className={input}
                value={p}
                onChange={(e) =>
                  setParams(
                    params.map((x, j) => (j === i ? e.target.value : x)),
                  )
                }
              />
            </Field>
          ))}
        {pick && (
          <p className="whitespace-pre-wrap rounded-lg bg-emerald-50 p-3 text-sm text-slate-800">
            {preview}
          </p>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={!pick || busy || params.some((p) => !p.trim())}
          onClick={async () => {
            if (!pick) return;
            setBusy(true);
            setError('');
            try {
              await api(
                authFetch,
                `/api/channels/conversations/${conversationId}/whatsapp-template`,
                'POST',
                {
                  name: pick.name,
                  language: pick.language,
                  params,
                  body: pick.body,
                },
              );
              onClose();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Send
        </button>
      </div>
    </Modal>
  );
}

// ─── New message to a phone number ─────────────────────────────────────────────
interface SendOptions {
  sms: { id: string; provider: string; label: string; from_number: string }[];
  whatsapp: { id: string; label: string; display_phone: string }[];
}

export function NewPhoneMessage({
  authFetch,
  onClose,
  onStarted,
}: {
  authFetch: AuthFetch;
  onClose: () => void;
  onStarted?: (conversationId: string) => void;
}) {
  const [opts, setOpts] = useState<SendOptions | null>(null);
  const [via, setVia] = useState('');
  const [f, setF] = useState({ to: '', name: '', text: '' });
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [pick, setPick] = useState<Template | null>(null);
  const [params, setParams] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SendOptions>(authFetch, '/api/channels/send-options')
      .then((o) => {
        setOpts(o);
        setVia(
          o.whatsapp[0]
            ? `whatsapp_cloud:${o.whatsapp[0].id}`
            : o.sms[0]
              ? `sms:${o.sms[0].id}`
              : '',
        );
      })
      .catch((e) => setError((e as Error).message));
  }, [authFetch]);
  const [kind, accountId] = via.split(':');
  const isCloud = kind === 'whatsapp_cloud';
  useEffect(() => {
    setTemplates(null);
    setPick(null);
    if (!isCloud || !accountId) return;
    api<Template[]>(
      authFetch,
      `/api/channels/whatsapp/accounts/${accountId}/templates`,
    )
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, [authFetch, isCloud, accountId]);
  const none = opts && !opts.sms.length && !opts.whatsapp.length;
  return (
    <Modal title="New SMS or WhatsApp message" onClose={onClose}>
      {done ? (
        <div className="space-y-3">
          <Notice kind="ok">{done}</Notice>
          <button type="button" className={btnPrimary} onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {none && (
            <Notice kind="info">
              Connect a WhatsApp number below, or add an SMS number under
              Campaigns → SMS providers, to start sending.
            </Notice>
          )}
          {opts && !none && (
            <Field id="via" title="Send from">
              <select
                id="via"
                className={input}
                value={via}
                onChange={(e) => setVia(e.target.value)}
              >
                {opts.whatsapp.map((w) => (
                  <option key={w.id} value={`whatsapp_cloud:${w.id}`}>
                    WhatsApp · {w.label}
                    {w.display_phone && w.display_phone !== w.label
                      ? ` (${w.display_phone})`
                      : ''}
                  </option>
                ))}
                {opts.sms.map((s) => (
                  <option key={s.id} value={`sms:${s.id}`}>
                    SMS · {s.label} {s.from_number}
                  </option>
                ))}
                {opts.sms
                  .filter((s) => s.provider === 'twilio')
                  .map((s) => (
                    <option
                      key={`tw-${s.id}`}
                      value={`twilio_whatsapp:${s.id}`}
                    >
                      WhatsApp via Twilio · {s.from_number}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="np-to"
              title="Phone number"
              hint="With country code, e.g. +923001234567"
            >
              <input
                id="np-to"
                className={input}
                inputMode="tel"
                value={f.to}
                onChange={(e) => setF({ ...f, to: e.target.value })}
              />
            </Field>
            <Field id="np-name" title="Name (optional)">
              <input
                id="np-name"
                className={input}
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
              />
            </Field>
          </div>
          {isCloud ? (
            <>
              <Notice kind="info">
                WhatsApp needs an approved template to start a conversation.
                Once the customer replies, you can write freely for 24 hours.
              </Notice>
              <Field id="np-tpl" title="Template">
                <select
                  id="np-tpl"
                  className={input}
                  value={pick ? `${pick.name}|${pick.language}` : ''}
                  onChange={(e) => {
                    const t =
                      templates?.find(
                        (x) => `${x.name}|${x.language}` === e.target.value,
                      ) || null;
                    setPick(t);
                    setParams(Array.from({ length: t?.params || 0 }, () => ''));
                  }}
                >
                  <option value="">
                    {templates === null
                      ? 'Loading…'
                      : templates.length
                        ? 'Choose…'
                        : 'No approved templates (add the Business Account ID and create one in WhatsApp Manager)'}
                  </option>
                  {(templates || []).map((t) => (
                    <option
                      key={`${t.name}|${t.language}`}
                      value={`${t.name}|${t.language}`}
                    >
                      {t.name} ({t.language})
                    </option>
                  ))}
                </select>
              </Field>
              {params.map((p, i) => (
                <Field key={i} id={`np-p${i}`} title={`Field {{${i + 1}}}`}>
                  <input
                    id={`np-p${i}`}
                    className={input}
                    value={p}
                    onChange={(e) =>
                      setParams(
                        params.map((x, j) => (j === i ? e.target.value : x)),
                      )
                    }
                  />
                </Field>
              ))}
            </>
          ) : (
            <Field id="np-text" title="Message">
              <textarea
                id="np-text"
                rows={4}
                className={input}
                value={f.text}
                onChange={(e) => setF({ ...f, text: e.target.value })}
              />
            </Field>
          )}
          {kind === 'twilio_whatsapp' && (
            <p className="text-xs text-slate-500">
              Twilio only delivers free text if the customer wrote to you in the
              last 24 hours.
            </p>
          )}
          {error && <Notice kind="error">{error}</Notice>}
          <button
            type="button"
            className={btnPrimary}
            disabled={
              busy ||
              !via ||
              !f.to.trim() ||
              (isCloud
                ? !pick || params.some((p) => !p.trim())
                : !f.text.trim())
            }
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                const out = await api<{
                  conversation: { id: string };
                  message: {
                    delivery_status?: string;
                    delivery_error?: string;
                  };
                }>(authFetch, '/api/channels/conversations', 'POST', {
                  via: kind,
                  account_id: accountId,
                  to: f.to,
                  name: f.name,
                  text: f.text,
                  template:
                    isCloud && pick
                      ? {
                          name: pick.name,
                          language: pick.language,
                          params,
                          body: pick.body,
                        }
                      : undefined,
                });
                if (out.message.delivery_status === 'failed')
                  setError(
                    `Saved in the inbox, but not delivered: ${out.message.delivery_error || 'unknown error'}`,
                  );
                else {
                  setDone('Sent. The conversation is in your Inbox.');
                  onStarted?.(out.conversation.id);
                }
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Send
          </button>
        </div>
      )}
    </Modal>
  );
}

// ─── Settings page ──────────────────────────────────────────────────────────────
interface WaAccount {
  id: string;
  label: string;
  brand_id: string | null;
  phone_number_id: string;
  waba_id: string;
  display_phone: string;
  verify_token: string;
  webhook_url: string;
}
interface SmsProvider {
  id: string;
  provider: string;
  label: string;
  from_number: string;
  inbound_url?: string;
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs text-slate-800">
          {value}
        </code>
        <button
          type="button"
          className={`${btnGhost} px-2 py-1`}
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
    </div>
  );
}

function WhatsAppForm({
  authFetch,
  account,
  brands,
  onClose,
  onSaved,
}: {
  authFetch: AuthFetch;
  account: WaAccount | null;
  brands: { id: string; brand_name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState({
    label: account?.label || '',
    phone_number_id: account?.phone_number_id || '',
    waba_id: account?.waba_id || '',
    access_token: '',
    app_secret: '',
    brand_id: account?.brand_id || '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  return (
    <Modal
      title={account ? 'Edit WhatsApp number' : 'Connect a WhatsApp number'}
      onClose={onClose}
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-500">
          From your Meta app → WhatsApp → API Setup. Use a permanent System User
          token with whatsapp_business_messaging and
          whatsapp_business_management.
        </p>
        <Field id="wa-pn" title="Phone number ID">
          <input
            id="wa-pn"
            className={input}
            value={f.phone_number_id}
            onChange={set('phone_number_id')}
          />
        </Field>
        <Field
          id="wa-waba"
          title="WhatsApp Business Account ID"
          hint="Needed for templates"
        >
          <input
            id="wa-waba"
            className={input}
            value={f.waba_id}
            onChange={set('waba_id')}
          />
        </Field>
        <Field
          id="wa-token"
          title="Access token"
          hint={account ? 'Leave blank to keep the saved token' : undefined}
        >
          <input
            id="wa-token"
            type="password"
            autoComplete="off"
            className={input}
            value={f.access_token}
            onChange={set('access_token')}
          />
        </Field>
        <Field
          id="wa-secret"
          title="App secret"
          hint={
            account
              ? 'Leave blank to keep the saved secret'
              : 'Meta app → Settings → Basic. Used to check webhooks really come from Meta.'
          }
        >
          <input
            id="wa-secret"
            type="password"
            autoComplete="off"
            className={input}
            value={f.app_secret}
            onChange={set('app_secret')}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="wa-label" title="Name (optional)">
            <input
              id="wa-label"
              className={input}
              value={f.label}
              onChange={set('label')}
            />
          </Field>
          <Field id="wa-brand" title="Brand">
            <select
              id="wa-brand"
              className={input}
              value={f.brand_id}
              onChange={set('brand_id')}
            >
              <option value="">Default brand</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.brand_name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await api(
                authFetch,
                account
                  ? `/api/channels/whatsapp/accounts/${account.id}`
                  : '/api/channels/whatsapp/accounts',
                account ? 'PATCH' : 'POST',
                f,
              );
              onSaved();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Checking with Meta…' : account ? 'Save' : 'Connect'}
        </button>
      </div>
    </Modal>
  );
}

export function PhoneChannelsSection({
  authFetch,
  canEdit,
  canSeeSms,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  canSeeSms: boolean;
}) {
  const [accounts, setAccounts] = useState<WaAccount[]>([]);
  const [sms, setSms] = useState<SmsProvider[]>([]);
  const [brands, setBrands] = useState<{ id: string; brand_name: string }[]>(
    [],
  );
  const [modal, setModal] = useState<null | 'new' | 'send' | WaAccount>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setAccounts(
        await api<WaAccount[]>(authFetch, '/api/channels/whatsapp/accounts'),
      );
    } catch (e) {
      setError((e as Error).message);
    }
    if (canSeeSms)
      void api<SmsProvider[]>(authFetch, '/api/campaigns/sms-providers')
        .then(setSms)
        .catch(() => {});
    void api<{ id: string; brand_name: string }[]>(
      authFetch,
      '/api/channels/brands',
    )
      .then(setBrands)
      .catch(() => {});
  }, [authFetch, canSeeSms]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto p-6">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold text-slate-900">
            SMS & WhatsApp
          </h1>
          <p className="text-sm text-slate-500">
            Customers’ texts and WhatsApp messages arrive in your Inbox, and
            your replies go back to their phone.
          </p>
        </div>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => setModal('send')}
        >
          <MessageSquarePlus size={15} /> New message
        </button>
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="mr-auto font-semibold text-slate-900">
            WhatsApp (Meta Cloud API)
          </h2>
          {canEdit && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => setModal('new')}
            >
              <Plus size={15} /> Connect number
            </button>
          )}
        </div>
        {!accounts.length && (
          <p className="text-sm text-slate-500">
            No WhatsApp numbers connected yet.
          </p>
        )}
        <div className="space-y-4">
          {accounts.map((a) => (
            <div key={a.id} className="rounded-lg border border-slate-200 p-4">
              <div className="mb-3 flex items-center gap-2">
                <p className="mr-auto font-medium text-slate-900">
                  {a.label}{' '}
                  {a.display_phone !== a.label && (
                    <span className="text-sm font-normal text-slate-500">
                      {a.display_phone}
                    </span>
                  )}
                </p>
                {canEdit && (
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() => setModal(a)}
                  >
                    Edit
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className={btnGhost}
                    aria-label={`Disconnect ${a.label}`}
                    onClick={async () => {
                      if (
                        window.confirm(
                          `Disconnect ${a.label}? Existing conversations stay in the inbox, but replies will stop sending.`,
                        )
                      ) {
                        await api(
                          authFetch,
                          `/api/channels/whatsapp/accounts/${a.id}`,
                          'DELETE',
                        );
                        void load();
                      }
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              <p className="mb-2 text-xs text-slate-500">
                In your Meta app → WhatsApp → Configuration, set the webhook to
                these values and subscribe to <b>messages</b>:
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <CopyField label="Callback URL" value={a.webhook_url} />
                <CopyField label="Verify token" value={a.verify_token} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-1 font-semibold text-slate-900">
          SMS (and WhatsApp through Twilio)
        </h2>
        <p className="mb-3 text-sm text-slate-500">
          SMS uses the numbers under Campaigns → SMS providers (Twilio, Vonage,
          Plivo, Telnyx, MessageBird or a local gateway). Set each provider’s
          incoming-message webhook to the address below, and replies appear in
          the Inbox. A Twilio number enabled for WhatsApp works the same way.
        </p>
        {!canSeeSms && (
          <p className="text-sm text-slate-500">
            You need the Marketing permission to see SMS numbers.
          </p>
        )}
        {canSeeSms && !sms.length && (
          <p className="text-sm text-slate-500">
            No SMS numbers yet. Add one under Campaigns → SMS providers.
          </p>
        )}
        <div className="space-y-3">
          {sms.map((p) => (
            <div key={p.id} className="rounded-lg border border-slate-200 p-4">
              <p className="mb-2 font-medium text-slate-900">
                {p.label || p.provider}{' '}
                <span className="text-sm font-normal text-slate-500">
                  {p.from_number}
                </span>
              </p>
              {p.inbound_url && (
                <CopyField
                  label="Incoming message webhook"
                  value={p.inbound_url}
                />
              )}
            </div>
          ))}
        </div>
      </section>

      {(modal === 'new' || (modal && typeof modal === 'object')) && (
        <WhatsAppForm
          authFetch={authFetch}
          account={typeof modal === 'object' ? modal : null}
          brands={brands}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void load();
          }}
        />
      )}
      {modal === 'send' && (
        <NewPhoneMessage authFetch={authFetch} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
