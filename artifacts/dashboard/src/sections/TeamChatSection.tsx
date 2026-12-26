import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Hash,
  Lock,
  MessageSquareReply,
  Paperclip,
  Pencil,
  Plus,
  Search,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import type { AuthFetch } from './AuditLogSection';
import {
  api,
  btnGhost,
  btnPrimary,
  Field,
  input,
  Modal,
  Notice,
} from './pos/shared';

interface Channel {
  id: string;
  kind: 'channel' | 'dm';
  name: string;
  topic: string;
  private: boolean;
  muted: boolean;
  unread: number;
  mentions: number;
  people: { id: string; name: string }[] | null;
}
interface Attachment {
  name: string;
  url: string;
  type: string;
  size: number;
}
export interface ChatMessage {
  id: string;
  channel_id: string;
  agent_id: string | null;
  parent_id: string | null;
  author: string | null;
  body: string;
  mentions: string[];
  mention_all: boolean;
  attachments: Attachment[];
  reply_count: number;
  reactions: { emoji: string; count: number; mine: boolean }[];
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
}
interface Person {
  id: string;
  name: string;
  email: string;
  role: string;
  online: boolean;
}
interface ChatEvent {
  type: 'message' | 'edit' | 'delete' | 'reaction';
  channel_id: string;
  message: ChatMessage;
}

const QUICK = ['👍', '❤️', '😂', '🎉', '✅', '👀'];
const label = (c: Channel) =>
  c.kind === 'dm'
    ? (c.people || []).map((p) => p.name).join(', ') || 'Just you'
    : c.name;

/** "Olivia Owner" → "OO", "Sam" → "SA". */
export function initials(name: string | null) {
  const w = (name || '?').trim().split(/\s+/);
  return (
    w.length > 1 ? w[0][0] + w[w.length - 1][0] : w[0].slice(0, 2)
  ).toUpperCase();
}

/** Applies a real-time event to a message list (new, edited, deleted, reacted). */
export function applyEvent(list: ChatMessage[], e: ChatEvent): ChatMessage[] {
  const m = e.message;
  if (e.type === 'message') {
    if (m.parent_id)
      return list.map((x) =>
        x.id === m.parent_id
          ? {
              ...x,
              reply_count:
                x.reply_count + (list.some((y) => y.id === m.id) ? 0 : 1),
            }
          : x,
      );
    return list.some((x) => x.id === m.id) ? list : [...list, m];
  }
  if (e.type === 'delete')
    return list.map((x) =>
      x.id === m.id
        ? {
            ...x,
            deleted_at: new Date().toISOString(),
            body: '',
            attachments: [],
          }
        : x,
    );
  // Reactions arrive with "mine" computed for the sender; recompute for this viewer.
  return list.map((x) => {
    if (x.id !== m.id) return x;
    if (e.type === 'reaction') {
      // Counts come from the event; whether *I* reacted is kept from my own copy.
      const mineBefore = new Set(
        x.reactions.filter((r) => r.mine).map((r) => r.emoji),
      );
      return {
        ...x,
        reactions: m.reactions.map((r) => ({
          ...r,
          mine: mineBefore.has(r.emoji),
        })),
      };
    }
    return { ...x, body: m.body, edited_at: m.edited_at };
  });
}

/** Splits a message into text and highlighted @mentions of known names. */
export function renderParts(body: string, names: string[]) {
  if (!names.length && !/@(channel|everyone)/.test(body))
    return [{ text: body, mention: false }];
  const esc = names
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .sort((a, b) => b.length - a.length);
  const alt = `@(?:${esc.join('|')}|channel|everyone)`;
  const whole = new RegExp(`^${alt}$`);
  return body
    .split(new RegExp(`(${alt})`))
    .filter(Boolean)
    .map((t) => ({ text: t, mention: whole.test(t) }));
}

function fmtTime(d: string) {
  const dt = new Date(d);
  const today = new Date().toDateString() === dt.toDateString();
  return today
    ? dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : dt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function MessageRow({
  m,
  meId,
  isAdmin,
  people,
  onReact,
  onThread,
  onEdit,
  onDelete,
}: {
  m: ChatMessage;
  meId: string;
  isAdmin: boolean;
  people: Person[];
  onReact: (m: ChatMessage, e: string) => void;
  onThread?: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
}) {
  const [picker, setPicker] = useState(false);
  const names = people
    .filter((p) => m.mentions.includes(p.id))
    .map((p) => p.name);
  const mine = m.agent_id === meId;
  const mentionsMe = m.mentions.includes(meId) || m.mention_all;
  return (
    <div
      className={`group relative flex gap-3 px-4 py-2 hover:bg-slate-50 ${mentionsMe && !mine ? 'bg-amber-50' : ''}`}
    >
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-xs font-semibold text-slate-700">
        {initials(m.author)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-slate-900">
            {m.author || 'Former member'}
          </span>
          <span className="text-xs text-slate-400">
            {fmtTime(m.created_at)}
            {m.edited_at && ' (edited)'}
          </span>
        </div>
        {m.deleted_at ? (
          <p className="text-sm italic text-slate-400">
            This message was deleted.
          </p>
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm text-slate-800">
            {renderParts(m.body, names).map((p, i) =>
              p.mention ? (
                <span
                  key={i}
                  className="rounded bg-amber-100 px-0.5 font-medium text-amber-800"
                >
                  {p.text}
                </span>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </p>
        )}
        {!m.deleted_at &&
          m.attachments.map((a) => (
            <a
              key={a.url}
              href={a.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
            >
              <Paperclip size={13} /> {a.name}
            </a>
          ))}
        {(m.reactions.length > 0 || m.reply_count > 0) && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {m.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                onClick={() => onReact(m, r.emoji)}
                className={`rounded-full border px-2 py-0.5 text-xs ${r.mine ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}
              >
                {r.emoji} {r.count}
              </button>
            ))}
            {m.reply_count > 0 && onThread && (
              <button
                type="button"
                className="text-xs font-medium text-amber-700 hover:underline"
                onClick={() => onThread(m)}
              >
                {m.reply_count} {m.reply_count === 1 ? 'reply' : 'replies'}
              </button>
            )}
          </div>
        )}
      </div>
      {!m.deleted_at && (
        <div className="absolute right-3 top-1 hidden items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm group-hover:flex">
          <button
            type="button"
            className="oc-icon-btn p-1"
            aria-label="Add reaction"
            onClick={() => setPicker((v) => !v)}
          >
            <SmilePlus size={15} />
          </button>
          {onThread && (
            <button
              type="button"
              className="oc-icon-btn p-1"
              aria-label="Reply in thread"
              onClick={() => onThread(m)}
            >
              <MessageSquareReply size={15} />
            </button>
          )}
          {mine && (
            <button
              type="button"
              className="oc-icon-btn p-1"
              aria-label="Edit message"
              onClick={() => onEdit(m)}
            >
              <Pencil size={15} />
            </button>
          )}
          {(mine || isAdmin) && (
            <button
              type="button"
              className="oc-icon-btn p-1"
              aria-label="Delete message"
              onClick={() => onDelete(m)}
            >
              <Trash2 size={15} />
            </button>
          )}
          {picker && (
            <div className="oc-popover absolute right-0 top-8 z-10 flex gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
              {QUICK.map((e) => (
                <button
                  key={e}
                  type="button"
                  className="rounded px-1.5 py-1 text-lg hover:bg-slate-100"
                  onClick={() => {
                    setPicker(false);
                    onReact(m, e);
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Composer({
  authFetch,
  people,
  placeholder,
  onSend,
}: {
  authFetch: AuthFetch;
  people: Person[];
  placeholder: string;
  onSend: (b: {
    body: string;
    mentions: string[];
    mention_all: boolean;
    attachments: Attachment[];
  }) => Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<Person[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const matches =
    query !== null
      ? people
          .filter((p) => p.name.toLowerCase().startsWith(query.toLowerCase()))
          .slice(0, 6)
      : [];
  const pick = (p: Person) => {
    setBody((b) => b.replace(/@(\w*)$/, `@${p.name} `));
    setMentions((m) => (m.some((x) => x.id === p.id) ? m : [...m, p]));
    setQuery(null);
    ref.current?.focus();
  };
  const send = async () => {
    if (!body.trim() && !files.length) return;
    setBusy(true);
    setError('');
    try {
      await onSend({
        body,
        mentions: mentions
          .filter((p) => body.includes(`@${p.name}`))
          .map((p) => p.id),
        mention_all: /@(channel|everyone)\b/.test(body),
        attachments: files,
      });
      setBody('');
      setMentions([]);
      setFiles([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const upload = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) return setError('Files can be up to 10 MB');
    const data = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] || '');
      r.readAsDataURL(f);
    });
    try {
      const out = await api<{ url: string }>(
        authFetch,
        '/api/conversations/upload',
        'POST',
        { filename: f.name, mimeType: f.type, data },
      );
      setFiles((x) => [
        ...x,
        { name: f.name, url: out.url, type: f.type, size: f.size },
      ]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="relative border-t border-slate-200 p-3">
      {matches.length > 0 && (
        <div className="oc-popover absolute bottom-full left-3 mb-1 w-64 rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
          {matches.map((p) => (
            <button
              key={p.id}
              type="button"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50"
              onClick={() => pick(p)}
            >
              <span
                className={`h-2 w-2 rounded-full ${p.online ? 'bg-emerald-500' : 'bg-slate-300'}`}
              />{' '}
              {p.name}
            </button>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {files.map((f) => (
            <span
              key={f.url}
              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs"
            >
              {f.name}
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() =>
                  setFiles((x) => x.filter((y) => y.url !== f.url))
                }
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {error && (
        <div className="mb-2">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white p-2 focus-within:border-amber-400">
        <label
          className="oc-icon-btn cursor-pointer p-1.5"
          aria-label="Attach a file"
        >
          <Paperclip size={17} />
          <input
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = '';
            }}
          />
        </label>
        <textarea
          ref={ref}
          rows={1}
          className="max-h-40 min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm text-slate-800 focus:outline-none"
          placeholder={placeholder}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            const m = e.target.value.match(/@(\w*)$/);
            setQuery(m ? m[1] : null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (matches.length) pick(matches[0]);
              else void send();
            }
            if (e.key === 'Escape') setQuery(null);
          }}
          aria-label="Message"
        />
        <button
          type="button"
          className={btnPrimary}
          disabled={busy || (!body.trim() && !files.length)}
          onClick={() => void send()}
        >
          Send
        </button>
      </div>
      <p className="mt-1 text-[11px] text-slate-400">
        Enter to send · Shift+Enter for a new line · @ to mention
      </p>
    </div>
  );
}

export function TeamChatSection({
  authFetch,
  meId,
  isAdmin,
}: {
  authFetch: AuthFetch;
  meId: string;
  isAdmin: boolean;
}) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [activeId, setActiveId] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [thread, setThread] = useState<{
    root: ChatMessage;
    replies: ChatMessage[];
  } | null>(null);
  const [modal, setModal] = useState<
    null | 'channel' | 'dm' | 'browse' | 'search'
  >(null);
  const [error, setError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const active = channels.find((c) => c.id === activeId);

  const loadChannels = useCallback(async () => {
    const list = await api<Channel[]>(authFetch, '/api/chat/channels');
    setChannels(list);
    setActiveId((cur) => cur || list[0]?.id || '');
  }, [authFetch]);
  useEffect(() => {
    void loadChannels().catch((e) => setError(e.message));
    void api<Person[]>(authFetch, '/api/chat/people')
      .then(setPeople)
      .catch(() => {});
  }, [authFetch, loadChannels]);

  const loadMessages = useCallback(
    async (id: string) => {
      setMessages(
        await api<ChatMessage[]>(
          authFetch,
          `/api/chat/channels/${id}/messages`,
        ),
      );
      void authFetch(`/api/chat/channels/${id}/read`, { method: 'POST' });
      setChannels((cs) =>
        cs.map((c) => (c.id === id ? { ...c, unread: 0, mentions: 0 } : c)),
      );
      setTimeout(
        () => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }),
        30,
      );
    },
    [authFetch],
  );
  useEffect(() => {
    if (activeId) {
      setThread(null);
      void loadMessages(activeId);
    }
  }, [activeId, loadMessages]);

  // Real-time events from the dashboard socket, plus a slow poll as a safety net.
  useEffect(() => {
    const onEvent = (ev: Event) => {
      const e = (ev as CustomEvent<ChatEvent>).detail;
      if (e.channel_id === activeId) {
        setMessages((list) => applyEvent(list, e));
        setThread((t) =>
          t && (e.message.parent_id === t.root.id || e.message.id === t.root.id)
            ? {
                root:
                  e.message.id === t.root.id
                    ? { ...t.root, ...applyEvent([t.root], e)[0] }
                    : t.root,
                replies:
                  e.message.parent_id === t.root.id
                    ? applyEvent(t.replies, {
                        ...e,
                        message: { ...e.message, parent_id: null },
                      })
                    : t.replies,
              }
            : t,
        );
        if (e.type === 'message' && !e.message.parent_id) {
          void authFetch(`/api/chat/channels/${activeId}/read`, {
            method: 'POST',
          });
          setTimeout(
            () =>
              listRef.current?.scrollTo({
                top: listRef.current.scrollHeight,
                behavior: 'smooth',
              }),
            30,
          );
        }
      } else if (e.type === 'message' && e.message.agent_id !== meId)
        void loadChannels();
    };
    window.addEventListener('oc-chat', onEvent);
    const t = setInterval(() => {
      void loadChannels();
    }, 15000);
    return () => {
      window.removeEventListener('oc-chat', onEvent);
      clearInterval(t);
    };
  }, [activeId, authFetch, loadChannels, meId]);

  const sendTo =
    (parentId?: string) =>
    async (b: {
      body: string;
      mentions: string[];
      mention_all: boolean;
      attachments: Attachment[];
    }) => {
      const m = await api<ChatMessage>(
        authFetch,
        `/api/chat/channels/${activeId}/messages`,
        'POST',
        { ...b, parent_id: parentId },
      );
      if (parentId) {
        setThread((t) =>
          t
            ? {
                ...t,
                replies: t.replies.some((x) => x.id === m.id)
                  ? t.replies
                  : [...t.replies, m],
              }
            : t,
        );
        setMessages((list) =>
          list.map((x) =>
            x.id === parentId ? { ...x, reply_count: x.reply_count + 1 } : x,
          ),
        );
      } else {
        setMessages((list) =>
          list.some((x) => x.id === m.id) ? list : [...list, m],
        );
        setTimeout(
          () =>
            listRef.current?.scrollTo({
              top: listRef.current.scrollHeight,
              behavior: 'smooth',
            }),
          30,
        );
      }
    };
  const replace = (m: ChatMessage) => {
    setMessages((list) =>
      list.map((x) => (x.id === m.id ? { ...x, ...m } : x)),
    );
    setThread((t) =>
      t
        ? {
            root: t.root.id === m.id ? { ...t.root, ...m } : t.root,
            replies: t.replies.map((x) => (x.id === m.id ? { ...x, ...m } : x)),
          }
        : t,
    );
  };
  const actions = {
    onReact: async (m: ChatMessage, emoji: string) =>
      replace(
        await api<ChatMessage>(
          authFetch,
          `/api/chat/messages/${m.id}/react`,
          'POST',
          { emoji },
        ),
      ),
    onEdit: async (m: ChatMessage) => {
      const b = window.prompt('Edit message', m.body);
      if (b && b !== m.body)
        replace(
          await api<ChatMessage>(
            authFetch,
            `/api/chat/messages/${m.id}`,
            'PATCH',
            { body: b },
          ),
        );
    },
    onDelete: async (m: ChatMessage) => {
      if (!window.confirm('Delete this message?')) return;
      await api(authFetch, `/api/chat/messages/${m.id}`, 'DELETE');
      replace({
        ...m,
        deleted_at: new Date().toISOString(),
        body: '',
        attachments: [],
      });
    },
  };
  const openThread = async (m: ChatMessage) =>
    setThread(await api(authFetch, `/api/chat/messages/${m.id}/thread`));
  const others = useMemo(
    () => people.filter((p) => p.id !== meId),
    [people, meId],
  );
  const online = useMemo(
    () => new Set(people.filter((p) => p.online).map((p) => p.id)),
    [people],
  );

  return (
    <div className="flex h-full w-full min-w-0 flex-1 overflow-hidden bg-white">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-50 md:flex">
        <div className="flex items-center gap-1 p-3">
          <button
            type="button"
            className={`${btnGhost} flex-1 justify-start`}
            onClick={() => setModal('search')}
          >
            <Search size={15} /> Search
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          <div className="flex items-center px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Channels
            <button
              type="button"
              className="oc-icon-btn ml-auto p-1"
              aria-label="Browse channels"
              onClick={() => setModal('browse')}
            >
              <Search size={13} />
            </button>
            <button
              type="button"
              className="oc-icon-btn p-1"
              aria-label="New channel"
              onClick={() => setModal('channel')}
            >
              <Plus size={14} />
            </button>
          </div>
          {channels
            .filter((c) => c.kind === 'channel')
            .map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveId(c.id)}
                className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm ${c.id === activeId ? 'bg-amber-100 font-medium text-slate-900' : c.unread && !c.muted ? 'font-semibold text-slate-900 hover:bg-slate-100' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                {c.private ? <Lock size={13} /> : <Hash size={13} />}
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                {c.mentions > 0 ? (
                  <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">
                    {c.mentions}
                  </span>
                ) : c.unread > 0 && !c.muted ? (
                  <span className="rounded-full bg-slate-300 px-1.5 text-[11px] text-slate-700">
                    {c.unread}
                  </span>
                ) : null}
              </button>
            ))}
          <div className="mt-3 flex items-center px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Direct messages
            <button
              type="button"
              className="oc-icon-btn ml-auto p-1"
              aria-label="New message"
              onClick={() => setModal('dm')}
            >
              <Plus size={14} />
            </button>
          </div>
          {channels
            .filter((c) => c.kind === 'dm')
            .map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveId(c.id)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${c.id === activeId ? 'bg-amber-100 font-medium text-slate-900' : c.unread ? 'font-semibold text-slate-900 hover:bg-slate-100' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${(c.people || []).some((p) => online.has(p.id)) ? 'bg-emerald-500' : 'bg-slate-300'}`}
                />
                <span className="min-w-0 flex-1 truncate">{label(c)}</span>
                {c.unread > 0 && (
                  <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">
                    {c.unread}
                  </span>
                )}
              </button>
            ))}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5">
          <select
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm md:hidden"
            value={activeId}
            onChange={(e) => setActiveId(e.target.value)}
            aria-label="Channel"
          >
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.kind === 'dm' ? label(c) : `#${c.name}`}
                {c.unread ? ` (${c.unread})` : ''}
              </option>
            ))}
          </select>
          <div className="hidden min-w-0 md:block">
            <p className="flex items-center gap-1.5 font-semibold text-slate-900">
              {active?.kind === 'channel' ? (
                active.private ? (
                  <Lock size={15} />
                ) : (
                  <Hash size={15} />
                )
              ) : null}
              {active ? label(active) : ''}
            </p>
            {active?.topic && (
              <p className="truncate text-xs text-slate-500">{active.topic}</p>
            )}
          </div>
          {active && (
            <div className="ml-auto flex gap-1">
              <button
                type="button"
                className={btnGhost}
                onClick={async () => {
                  await api(
                    authFetch,
                    `/api/chat/channels/${active.id}/mute`,
                    'POST',
                    { muted: !active.muted },
                  );
                  void loadChannels();
                }}
              >
                {active.muted ? 'Unmute' : 'Mute'}
              </button>
              {active.kind === 'channel' && active.name !== 'general' && (
                <button
                  type="button"
                  className={btnGhost}
                  onClick={async () => {
                    if (window.confirm(`Leave #${active.name}?`)) {
                      await api(
                        authFetch,
                        `/api/chat/channels/${active.id}/leave`,
                        'POST',
                      );
                      setActiveId('');
                      void loadChannels();
                    }
                  }}
                >
                  Leave
                </button>
              )}
            </div>
          )}
        </div>
        {error && (
          <div className="p-3">
            <Notice kind="error">{error}</Notice>
          </div>
        )}
        <div ref={listRef} className="flex-1 overflow-y-auto py-2">
          {messages.map((m) => (
            <MessageRow
              key={m.id}
              m={m}
              meId={meId}
              isAdmin={isAdmin}
              people={people}
              onThread={openThread}
              {...actions}
            />
          ))}
          {!messages.length && active && (
            <p className="p-8 text-center text-sm text-slate-400">
              This is the start of{' '}
              {active.kind === 'dm' ? 'your conversation' : `#${active.name}`}.
              Say hello!
            </p>
          )}
        </div>
        {active && (
          <Composer
            authFetch={authFetch}
            people={others}
            placeholder={
              active.kind === 'dm'
                ? `Message ${label(active)}`
                : `Message #${active.name}`
            }
            onSend={sendTo()}
          />
        )}
      </section>

      {thread && (
        <aside className="flex w-full max-w-sm shrink-0 flex-col border-l border-slate-200">
          <div className="flex items-center border-b border-slate-200 px-4 py-2.5">
            <p className="mr-auto font-semibold text-slate-900">Thread</p>
            <button
              type="button"
              className="oc-icon-btn p-1.5"
              aria-label="Close thread"
              onClick={() => setThread(null)}
            >
              <X size={16} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            <MessageRow
              m={thread.root}
              meId={meId}
              isAdmin={isAdmin}
              people={people}
              {...actions}
            />
            <p className="px-4 py-1 text-xs text-slate-400">
              {thread.replies.length}{' '}
              {thread.replies.length === 1 ? 'reply' : 'replies'}
            </p>
            {thread.replies.map((m) => (
              <MessageRow
                key={m.id}
                m={m}
                meId={meId}
                isAdmin={isAdmin}
                people={people}
                {...actions}
              />
            ))}
          </div>
          <Composer
            authFetch={authFetch}
            people={others}
            placeholder="Reply…"
            onSend={sendTo(thread.root.id)}
          />
        </aside>
      )}

      {modal === 'channel' && (
        <NewChannel
          authFetch={authFetch}
          people={others}
          onClose={() => setModal(null)}
          onDone={(id) => {
            setModal(null);
            void loadChannels().then(() => setActiveId(id));
          }}
        />
      )}
      {modal === 'dm' && (
        <NewDm
          authFetch={authFetch}
          people={others}
          onClose={() => setModal(null)}
          onDone={(id) => {
            setModal(null);
            void loadChannels().then(() => setActiveId(id));
          }}
        />
      )}
      {modal === 'browse' && (
        <Browse
          authFetch={authFetch}
          onClose={() => setModal(null)}
          onOpen={(id) => {
            setModal(null);
            void loadChannels().then(() => setActiveId(id));
          }}
        />
      )}
      {modal === 'search' && (
        <SearchModal
          authFetch={authFetch}
          onClose={() => setModal(null)}
          onOpen={(id) => {
            setModal(null);
            setActiveId(id);
          }}
        />
      )}
    </div>
  );
}

function NewChannel({
  authFetch,
  people,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  people: Person[];
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const [f, setF] = useState({
    name: '',
    topic: '',
    private: false,
    member_ids: [] as string[],
  });
  const [error, setError] = useState('');
  return (
    <Modal title="New channel" onClose={onClose}>
      <div className="space-y-3">
        <Field id="ch-name" title="Name" hint="Lower-case, e.g. sales-team">
          <input
            id="ch-name"
            className={input}
            value={f.name}
            onChange={(e) =>
              setF({
                ...f,
                name: e.target.value.toLowerCase().replace(/\s+/g, '-'),
              })
            }
          />
        </Field>
        <Field id="ch-topic" title="Topic (optional)">
          <input
            id="ch-topic"
            className={input}
            value={f.topic}
            onChange={(e) => setF({ ...f, topic: e.target.value })}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={f.private}
            onChange={(e) => setF({ ...f, private: e.target.checked })}
          />{' '}
          Private (only people you add can see it)
        </label>
        <Field title="Add people">
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
            {people.map((p) => (
              <label
                key={p.id}
                className="flex items-center gap-2 text-sm text-slate-700"
              >
                <input
                  type="checkbox"
                  checked={f.member_ids.includes(p.id)}
                  onChange={(e) =>
                    setF({
                      ...f,
                      member_ids: e.target.checked
                        ? [...f.member_ids, p.id]
                        : f.member_ids.filter((x) => x !== p.id),
                    })
                  }
                />
                {p.name}
              </label>
            ))}
          </div>
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={!f.name}
          onClick={async () => {
            setError('');
            try {
              onDone(
                (
                  await api<{ id: string }>(
                    authFetch,
                    '/api/chat/channels',
                    'POST',
                    f,
                  )
                ).id,
              );
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Create
        </button>
      </div>
    </Modal>
  );
}

function NewDm({
  authFetch,
  people,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  people: Person[];
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  return (
    <Modal title="New message" onClose={onClose}>
      <div className="space-y-3">
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
          {people.map((p) => (
            <label
              key={p.id}
              className="flex items-center gap-2 text-sm text-slate-700"
            >
              <input
                type="checkbox"
                checked={ids.includes(p.id)}
                onChange={(e) =>
                  setIds(
                    e.target.checked
                      ? [...ids, p.id]
                      : ids.filter((x) => x !== p.id),
                  )
                }
              />
              <span
                className={`h-2 w-2 rounded-full ${p.online ? 'bg-emerald-500' : 'bg-slate-300'}`}
              />
              {p.name} <span className="text-xs text-slate-400">{p.email}</span>
            </label>
          ))}
          {!people.length && (
            <p className="text-sm text-slate-400">
              Invite team members under Team first.
            </p>
          )}
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={!ids.length}
          onClick={async () => {
            setError('');
            try {
              onDone(
                (
                  await api<{ id: string }>(
                    authFetch,
                    '/api/chat/dms',
                    'POST',
                    { member_ids: ids },
                  )
                ).id,
              );
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Open conversation
        </button>
      </div>
    </Modal>
  );
}

function Browse({
  authFetch,
  onClose,
  onOpen,
}: {
  authFetch: AuthFetch;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [list, setList] = useState<
    {
      id: string;
      name: string;
      topic: string;
      members: number;
      joined: boolean;
    }[]
  >([]);
  useEffect(() => {
    void api<typeof list>(authFetch, '/api/chat/channels/browse').then(setList);
  }, [authFetch]);
  return (
    <Modal title="Browse channels" onClose={onClose}>
      <ul className="divide-y divide-slate-100">
        {list.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">#{c.name}</p>
              <p className="truncate text-xs text-slate-500">
                {c.members} members{c.topic ? ` · ${c.topic}` : ''}
              </p>
            </div>
            <button
              type="button"
              className={c.joined ? btnGhost : btnPrimary}
              onClick={async () => {
                if (!c.joined)
                  await api(
                    authFetch,
                    `/api/chat/channels/${c.id}/join`,
                    'POST',
                  );
                onOpen(c.id);
              }}
            >
              {c.joined ? 'Open' : 'Join'}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function SearchModal({
  authFetch,
  onClose,
  onOpen,
}: {
  authFetch: AuthFetch;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<
    {
      id: string;
      channel_id: string;
      body: string;
      author: string;
      channel_name: string;
      kind: string;
      created_at: string;
    }[]
  >([]);
  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(
      async () =>
        setHits(
          await api(authFetch, `/api/chat/search?q=${encodeURIComponent(q)}`),
        ),
      250,
    );
    return () => clearTimeout(t);
  }, [authFetch, q]);
  return (
    <Modal title="Search messages" onClose={onClose}>
      <input
        autoFocus
        className={input}
        placeholder="Search…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Search messages"
      />
      <ul className="mt-3 max-h-96 divide-y divide-slate-100 overflow-y-auto">
        {hits.map((h) => (
          <li key={h.id}>
            <button
              type="button"
              className="w-full py-2 text-left hover:bg-slate-50"
              onClick={() => onOpen(h.channel_id)}
            >
              <p className="text-xs text-slate-500">
                {h.kind === 'dm' ? 'Direct message' : `#${h.channel_name}`} ·{' '}
                {h.author} · {fmtTime(h.created_at)}
              </p>
              <p className="line-clamp-2 text-sm text-slate-800">{h.body}</p>
            </button>
          </li>
        ))}
        {q.length >= 2 && !hits.length && (
          <p className="py-4 text-center text-sm text-slate-400">
            No messages found.
          </p>
        )}
      </ul>
    </Modal>
  );
}
