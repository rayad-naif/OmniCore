import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  MapPin,
  Plus,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { AuthFetch } from './AuditLogSection';

// ── Types ────────────────────────────────────────────────────────────────────
type Status = 'pending' | 'confirmed' | 'cancelled' | 'completed' | 'no_show';
type Hours = Record<string, [string, string][]>;
interface Question {
  id: string;
  label: string;
  required: boolean;
  multiline: boolean;
}
interface Reminder {
  minutes: number;
  channel: 'email' | 'sms';
}
export interface Calendar {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  duration_min: number;
  interval_min: number;
  buffer_before_min: number;
  buffer_after_min: number;
  min_notice_min: number;
  max_days_ahead: number;
  assignment: 'round_robin' | 'single';
  location_type: 'staff_link' | 'in_person' | 'phone' | 'custom_link';
  location_value: string;
  questions: Question[];
  require_phone: boolean;
  auto_confirm: boolean;
  reminders: Reminder[];
  active: boolean;
  member_ids: string[];
  booking_url: string;
}
interface Appointment {
  id: string;
  calendar_id: string | null;
  agent_id: string | null;
  title: string;
  guest_name: string;
  guest_email: string;
  guest_phone: string;
  guest_timezone: string;
  starts_at: string;
  ends_at: string;
  status: Status;
  location: string;
  notes: string;
  answers: Record<string, string>;
  source: string;
  cancel_reason: string | null;
  calendar_name: string | null;
  color: string | null;
  questions: Question[] | null;
  agent_name: string | null;
}
interface StaffHours {
  timezone: string;
  hours: Hours;
  overrides: Record<string, [string, string][]>;
  meeting_link: string;
  configured: boolean;
}
interface Member {
  id: string;
  name: string;
  email: string;
  role: string;
  hours: StaffHours;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
const DAYS: [string, string][] = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
];
const STATUS_STYLE: Record<Status, string> = {
  pending: 'bg-amber-100 text-amber-700',
  confirmed: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-slate-100 text-slate-500',
  completed: 'bg-blue-100 text-blue-700',
  no_show: 'bg-red-100 text-red-700',
};
const STATUS_LABEL: Record<Status, string> = {
  pending: 'Waiting for confirmation',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  completed: 'Completed',
  no_show: 'No-show',
};
const LOCATION_LABEL: Record<Calendar['location_type'], string> = {
  staff_link: "Each person's video link (set under Availability)",
  in_person: 'In person (address)',
  phone: 'Phone call (we call the guest)',
  custom_link: 'One meeting link for everyone',
};

/** Monday 00:00 (local time) of the week containing `d`. */
export function weekStart(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const fmtTime = (d: string | Date) =>
  new Date(d).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
const fmtDay = (d: Date) =>
  d.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
/** "YYYY-MM-DDTHH:MM" for a datetime-local input, in local time. */
export function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** Lays out a day's appointments into side-by-side columns when they overlap. */
export function layoutDay<T extends { starts_at: string; ends_at: string }>(
  items: T[],
) {
  const sorted = [...items].sort((a, b) =>
    a.starts_at.localeCompare(b.starts_at),
  );
  const out: { item: T; col: number; cols: number }[] = [];
  let group: { item: T; col: number }[] = [];
  let groupEnd = 0;
  const flush = () => {
    const cols = Math.max(1, ...group.map((g) => g.col + 1));
    group.forEach((g) => out.push({ ...g, cols }));
    group = [];
  };
  for (const item of sorted) {
    const s = new Date(item.starts_at).getTime();
    const e = new Date(item.ends_at).getTime();
    if (group.length && s >= groupEnd) flush();
    const used = new Set(
      group
        .filter((g) => new Date(g.item.ends_at).getTime() > s)
        .map((g) => g.col),
    );
    let col = 0;
    while (used.has(col)) col++;
    group.push({ item, col });
    groupEnd = Math.max(groupEnd, e);
  }
  flush();
  return out;
}

async function readError(r: Response) {
  try {
    return (await r.json()).error || `Request failed (${r.status})`;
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

function Field({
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

// ── Schedule ─────────────────────────────────────────────────────────────────
const HOUR_PX = 64;

function Schedule({
  authFetch,
  calendars,
  team,
  canEdit,
  meId,
}: {
  authFetch: AuthFetch;
  calendars: Calendar[];
  team: Member[];
  canEdit: boolean;
  meId: string;
}) {
  const [week, setWeek] = useState(() => weekStart(new Date()));
  const [items, setItems] = useState<Appointment[]>([]);
  const [filterAgent, setFilterAgent] = useState('');
  const [open, setOpen] = useState<Appointment | null>(null);
  const [adding, setAdding] = useState<Date | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const q = new URLSearchParams({
      from: week.toISOString(),
      to: addDays(week, 7).toISOString(),
    });
    if (filterAgent) q.set('agentId', filterAgent);
    const r = await authFetch(`/api/calendars/appointments?${q}`);
    if (r.ok) setItems(await r.json());
    else setError(await readError(r));
  }, [authFetch, week, filterAgent]);
  useEffect(() => {
    void load();
  }, [load]);

  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(week, i)),
    [week],
  );
  const visible = items.filter((a) => a.status !== 'cancelled');
  const [startHour, endHour] = useMemo(() => {
    let s = 8;
    let e = 18;
    for (const a of visible) {
      s = Math.min(s, new Date(a.starts_at).getHours() - 1);
      e = Math.max(e, new Date(a.ends_at).getHours() + 1);
    }
    return [Math.max(0, s), Math.min(24, e)];
  }, [visible]);
  const today = new Date();
  const upcoming = items
    .filter((a) => a.status !== 'cancelled' && new Date(a.ends_at) >= today)
    .slice(0, 8);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="oc-icon-btn p-2"
          aria-label="Previous week"
          onClick={() => setWeek(addDays(week, -7))}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          type="button"
          className={btnGhost}
          onClick={() => setWeek(weekStart(new Date()))}
        >
          Today
        </button>
        <button
          type="button"
          className="oc-icon-btn p-2"
          aria-label="Next week"
          onClick={() => setWeek(addDays(week, 7))}
        >
          <ChevronRight size={18} />
        </button>
        <h2 className="mx-2 text-base font-semibold text-slate-900">
          {week.toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
          })}{' '}
          –{' '}
          {addDays(week, 6).toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}
        </h2>
        <select
          className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
          value={filterAgent}
          onChange={(e) => setFilterAgent(e.target.value)}
          aria-label="Show appointments for"
        >
          <option value="">Everyone</option>
          {team.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id === meId ? `${m.name} (you)` : m.name}
            </option>
          ))}
        </select>
        {canEdit && calendars.length > 0 && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setAdding(new Date())}
          >
            <Plus size={15} /> New appointment
          </button>
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {!calendars.length && (
        <Notice kind="info">
          Create a calendar first (Calendars tab), then share its booking link
          or add appointments here.
        </Notice>
      )}

      {/* Week grid (desktop) */}
      <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
        <div className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-slate-200">
          <div />
          {days.map((d) => (
            <div
              key={d.toISOString()}
              className={`px-2 py-2 text-center text-xs font-medium ${sameDay(d, today) ? 'text-amber-700' : 'text-slate-500'}`}
            >
              {fmtDay(d)}
            </div>
          ))}
        </div>
        <div className="max-h-[620px] overflow-y-auto">
          <div
            className="relative grid grid-cols-[56px_repeat(7,1fr)]"
            style={{ height: (endHour - startHour) * HOUR_PX }}
          >
            <div className="relative">
              {Array.from({ length: endHour - startHour }, (_, i) => (
                <div
                  key={i}
                  className="absolute right-2 mt-0.5 text-[11px] text-slate-400"
                  style={{ top: i * HOUR_PX }}
                >
                  {new Date(2000, 0, 1, startHour + i).toLocaleTimeString(
                    undefined,
                    { hour: 'numeric' },
                  )}
                </div>
              ))}
            </div>
            {days.map((d) => {
              const dayItems = visible.filter((a) =>
                sameDay(new Date(a.starts_at), d),
              );
              return (
                <div
                  key={d.toISOString()}
                  className="relative border-l border-slate-100"
                  onDoubleClick={(e) => {
                    if (!canEdit || !calendars.length) return;
                    const rect = (
                      e.currentTarget as HTMLDivElement
                    ).getBoundingClientRect();
                    const mins =
                      Math.floor(((e.clientY - rect.top) / HOUR_PX) * 2) * 30;
                    const at = new Date(d);
                    at.setHours(startHour, mins, 0, 0);
                    setAdding(at);
                  }}
                >
                  {Array.from({ length: endHour - startHour }, (_, i) => (
                    <div
                      key={i}
                      className="absolute inset-x-0 border-t border-slate-100"
                      style={{ top: i * HOUR_PX }}
                    />
                  ))}
                  {layoutDay(dayItems).map(({ item: a, col, cols }) => {
                    const s = new Date(a.starts_at);
                    const top =
                      ((s.getHours() - startHour) * 60 + s.getMinutes()) *
                      (HOUR_PX / 60);
                    const h = Math.max(
                      22,
                      ((new Date(a.ends_at).getTime() - s.getTime()) / 60000) *
                        (HOUR_PX / 60) -
                        2,
                    );
                    return (
                      <button
                        type="button"
                        key={a.id}
                        onClick={() => setOpen(a)}
                        className="absolute overflow-hidden rounded-md border-l-4 bg-slate-50 px-1.5 py-0.5 text-left text-xs text-slate-800 hover:bg-slate-100"
                        style={{
                          top,
                          height: h,
                          left: `calc(${(col / cols) * 100}% + 2px)`,
                          width: `calc(${100 / cols}% - 4px)`,
                          borderLeftColor: a.color || '#b8892f',
                        }}
                      >
                        <div className="truncate font-medium">
                          {a.guest_name}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          {fmtTime(a.starts_at)} · {a.calendar_name}
                        </div>
                        {a.status === 'pending' && (
                          <div className="text-[10px] font-medium text-amber-700">
                            Needs confirming
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
        {canEdit && calendars.length > 0 && (
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
            Double-click an empty time to add an appointment.
          </p>
        )}
      </div>

      {/* Agenda (mobile, and the upcoming list) */}
      <div className="rounded-xl border border-slate-200 bg-white md:hidden">
        {days.map((d) => {
          const list = visible.filter((a) => sameDay(new Date(a.starts_at), d));
          return (
            <div
              key={d.toISOString()}
              className="border-b border-slate-100 px-4 py-3 last:border-0"
            >
              <p
                className={`text-xs font-semibold ${sameDay(d, today) ? 'text-amber-700' : 'text-slate-500'}`}
              >
                {fmtDay(d)}
              </p>
              {list.length ? (
                list.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setOpen(a)}
                    className="mt-2 flex w-full items-center gap-3 rounded-lg border-l-4 bg-slate-50 px-3 py-2 text-left"
                    style={{ borderLeftColor: a.color || '#b8892f' }}
                  >
                    <span className="text-sm font-medium text-slate-800">
                      {fmtTime(a.starts_at)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-700">
                      {a.guest_name} · {a.calendar_name}
                    </span>
                  </button>
                ))
              ) : (
                <p className="mt-1 text-sm text-slate-400">No appointments</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="hidden rounded-xl border border-slate-200 bg-white p-4 md:block">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">
          Coming up this week
        </h3>
        {upcoming.length ? (
          <ul className="divide-y divide-slate-100">
            {upcoming.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => setOpen(a)}
                  className="flex w-full items-center gap-3 py-2 text-left hover:bg-slate-50"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: a.color || '#b8892f' }}
                  />
                  <span className="w-40 shrink-0 text-sm text-slate-600">
                    {fmtDay(new Date(a.starts_at))}, {fmtTime(a.starts_at)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-800">
                    {a.guest_name} · {a.calendar_name}
                  </span>
                  <span className="text-xs text-slate-500">{a.agent_name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[a.status]}`}
                  >
                    {STATUS_LABEL[a.status]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-400">
            Nothing else booked this week.
          </p>
        )}
      </div>

      {open && (
        <AppointmentPanel
          authFetch={authFetch}
          appt={open}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          onChanged={() => {
            void load();
            setOpen(null);
          }}
        />
      )}
      {adding && (
        <NewAppointment
          authFetch={authFetch}
          calendars={calendars}
          team={team}
          at={adding}
          meId={meId}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function Drawer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/30"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="h-full w-full max-w-md overflow-y-auto bg-white p-5 shadow-xl"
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

function AppointmentPanel({
  authFetch,
  appt,
  canEdit,
  onClose,
  onChanged,
}: {
  authFetch: AuthFetch;
  appt: Appointment;
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [notes, setNotes] = useState(appt.notes);
  const [moveTo, setMoveTo] = useState(toLocalInput(new Date(appt.starts_at)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const upcoming = ['pending', 'confirmed'].includes(appt.status);
  const patch = async (body: object) => {
    setBusy(true);
    setError('');
    const r = await authFetch(`/api/calendars/appointments/${appt.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!r.ok) {
      const msg = await readError(r);
      if (
        r.status === 409 &&
        'start' in body &&
        window.confirm(`${msg}. Book it anyway?`)
      )
        return patch({ ...body, force: true });
      return setError(msg);
    }
    onChanged();
  };
  return (
    <Drawer title={appt.calendar_name || 'Appointment'} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <span
          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[appt.status]}`}
        >
          {STATUS_LABEL[appt.status]}
        </span>
        <div className="space-y-1.5 text-slate-700">
          <p className="flex items-center gap-2">
            <Clock size={15} className="text-slate-400" />
            {new Date(appt.starts_at).toLocaleString(undefined, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              hour: '2-digit',
              minute: '2-digit',
            })}{' '}
            – {fmtTime(appt.ends_at)}
          </p>
          {appt.agent_name && (
            <p className="flex items-center gap-2">
              <User size={15} className="text-slate-400" />
              With {appt.agent_name}
            </p>
          )}
          {appt.location && (
            <p className="flex items-center gap-2">
              <MapPin size={15} className="text-slate-400" />
              {/^https?:\/\//.test(appt.location) ? (
                <a
                  className="truncate text-amber-700 hover:underline"
                  href={appt.location}
                  target="_blank"
                  rel="noreferrer"
                >
                  {appt.location}
                </a>
              ) : (
                appt.location
              )}
            </p>
          )}
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="font-medium text-slate-900">{appt.guest_name}</p>
          <p className="text-slate-600">{appt.guest_email}</p>
          {appt.guest_phone && (
            <p className="text-slate-600">{appt.guest_phone}</p>
          )}
          {appt.guest_timezone && (
            <p className="text-xs text-slate-400">
              Guest time zone: {appt.guest_timezone}
            </p>
          )}
        </div>
        {(appt.questions || [])
          .filter((q) => appt.answers?.[q.id])
          .map((q) => (
            <div key={q.id}>
              <p className="text-xs text-slate-500">{q.label}</p>
              <p className="whitespace-pre-wrap text-slate-800">
                {appt.answers[q.id]}
              </p>
            </div>
          ))}
        {appt.cancel_reason && (
          <p className="text-xs text-slate-500">
            Cancel reason: {appt.cancel_reason}
          </p>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        {canEdit && (
          <>
            <Field id="a-notes" title="Private notes">
              <textarea
                id="a-notes"
                className={`${input} min-h-[70px]`}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            {notes !== appt.notes && (
              <button
                type="button"
                className={btnGhost}
                disabled={busy}
                onClick={() => patch({ notes })}
              >
                Save notes
              </button>
            )}
            {upcoming && (
              <Field id="a-move" title="Move to">
                <div className="flex gap-2">
                  <input
                    id="a-move"
                    type="datetime-local"
                    className={input}
                    value={moveTo}
                    onChange={(e) => setMoveTo(e.target.value)}
                  />
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={
                      busy || moveTo === toLocalInput(new Date(appt.starts_at))
                    }
                    onClick={() =>
                      patch({ start: new Date(moveTo).toISOString() })
                    }
                  >
                    Move
                  </button>
                </div>
              </Field>
            )}
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              {appt.status === 'pending' && (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={busy}
                  onClick={() => patch({ status: 'confirmed' })}
                >
                  Confirm
                </button>
              )}
              {upcoming && new Date(appt.starts_at) < new Date() && (
                <>
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={busy}
                    onClick={() => patch({ status: 'completed' })}
                  >
                    Mark completed
                  </button>
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={busy}
                    onClick={() => patch({ status: 'no_show' })}
                  >
                    No-show
                  </button>
                </>
              )}
              {upcoming && (
                <button
                  type="button"
                  className={`${btn} border border-red-200 bg-white text-red-600 hover:bg-red-50`}
                  disabled={busy}
                  onClick={() => {
                    const reason = window.prompt(
                      'Cancel this appointment? The guest will be emailed. Reason (optional):',
                    );
                    if (reason !== null)
                      void patch({
                        status: 'cancelled',
                        cancel_reason: reason || 'Cancelled by the business',
                      });
                  }}
                >
                  Cancel appointment
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

function NewAppointment({
  authFetch,
  calendars,
  team,
  at,
  meId,
  onClose,
  onSaved,
}: {
  authFetch: AuthFetch;
  calendars: Calendar[];
  team: Member[];
  at: Date;
  meId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState({
    calendar_id: calendars[0]?.id || '',
    agent_id: calendars[0]?.member_ids.includes(meId)
      ? meId
      : calendars[0]?.member_ids[0] || meId,
    start: toLocalInput(at),
    name: '',
    email: '',
    phone: '',
    notes: '',
    notify_guest: true,
  });
  const [error, setError] = useState('');
  const save = async (force = false) => {
    setError('');
    const r = await authFetch('/api/calendars/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...f,
        start: new Date(f.start).toISOString(),
        force,
      }),
    });
    if (r.ok) return onSaved();
    const msg = await readError(r);
    if (r.status === 409 && window.confirm(`${msg}. Book it anyway?`))
      return save(true);
    return setError(msg);
  };
  return (
    <Drawer title="New appointment" onClose={onClose}>
      <div className="space-y-3">
        <Field id="n-cal" title="Calendar">
          <select
            id="n-cal"
            className={input}
            value={f.calendar_id}
            onChange={(e) => setF({ ...f, calendar_id: e.target.value })}
          >
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.duration_min} min)
              </option>
            ))}
          </select>
        </Field>
        <Field id="n-who" title="With">
          <select
            id="n-who"
            className={input}
            value={f.agent_id}
            onChange={(e) => setF({ ...f, agent_id: e.target.value })}
          >
            {team.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="n-start" title="Starts">
          <input
            id="n-start"
            type="datetime-local"
            className={input}
            value={f.start}
            onChange={(e) => setF({ ...f, start: e.target.value })}
          />
        </Field>
        <Field id="n-name" title="Guest name">
          <input
            id="n-name"
            className={input}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <Field id="n-email" title="Guest email">
          <input
            id="n-email"
            type="email"
            className={input}
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
          />
        </Field>
        <Field id="n-phone" title="Guest phone (optional)">
          <input
            id="n-phone"
            className={input}
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </Field>
        <Field id="n-notes" title="Private notes">
          <textarea
            id="n-notes"
            className={`${input} min-h-[60px]`}
            value={f.notes}
            onChange={(e) => setF({ ...f, notes: e.target.value })}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={f.notify_guest}
            onChange={(e) => setF({ ...f, notify_guest: e.target.checked })}
          />{' '}
          Email the guest a confirmation and invite
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex gap-2">
          <button
            type="button"
            className={btnPrimary}
            onClick={() => void save()}
          >
            Book
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Drawer>
  );
}

// ── Calendars ────────────────────────────────────────────────────────────────
function CalendarEditor({
  authFetch,
  cal,
  team,
  onClose,
  onSaved,
}: {
  authFetch: AuthFetch;
  cal: Calendar | null;
  team: Member[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [c, setC] = useState<Partial<Calendar>>(
    cal || {
      name: '',
      description: '',
      color: '#b8892f',
      duration_min: 30,
      interval_min: 30,
      buffer_before_min: 0,
      buffer_after_min: 0,
      min_notice_min: 120,
      max_days_ahead: 60,
      assignment: 'round_robin',
      location_type: 'staff_link',
      location_value: '',
      questions: [],
      require_phone: false,
      auto_confirm: true,
      reminders: [
        { minutes: 1440, channel: 'email' },
        { minutes: 60, channel: 'email' },
      ],
      active: true,
      member_ids: team[0] ? [team[0].id] : [],
    },
  );
  const [error, setError] = useState('');
  const set = (p: Partial<Calendar>) => setC((x) => ({ ...x, ...p }));
  const save = async () => {
    setError('');
    const r = await authFetch(
      cal ? `/api/calendars/${cal.id}` : '/api/calendars',
      {
        method: cal ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(c),
      },
    );
    if (!r.ok) return setError(await readError(r));
    onSaved();
  };
  const num = (k: keyof Calendar, v: string) =>
    set({ [k]: Number(v) } as Partial<Calendar>);
  return (
    <Drawer title={cal ? 'Edit calendar' : 'New calendar'} onClose={onClose}>
      <div className="space-y-3">
        <Field id="c-name" title="Name">
          <input
            id="c-name"
            className={input}
            value={c.name}
            placeholder="Free consultation"
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field id="c-desc" title="Description (shown on the booking page)">
          <textarea
            id="c-desc"
            className={`${input} min-h-[60px]`}
            value={c.description}
            onChange={(e) => set({ description: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="c-dur" title="Length (minutes)">
            <input
              id="c-dur"
              type="number"
              min={5}
              className={input}
              value={c.duration_min}
              onChange={(e) => num('duration_min', e.target.value)}
            />
          </Field>
          <Field id="c-int" title="Start times every (minutes)">
            <input
              id="c-int"
              type="number"
              min={5}
              className={input}
              value={c.interval_min}
              onChange={(e) => num('interval_min', e.target.value)}
            />
          </Field>
          <Field id="c-bb" title="Break before (minutes)">
            <input
              id="c-bb"
              type="number"
              min={0}
              className={input}
              value={c.buffer_before_min}
              onChange={(e) => num('buffer_before_min', e.target.value)}
            />
          </Field>
          <Field id="c-ba" title="Break after (minutes)">
            <input
              id="c-ba"
              type="number"
              min={0}
              className={input}
              value={c.buffer_after_min}
              onChange={(e) => num('buffer_after_min', e.target.value)}
            />
          </Field>
          <Field id="c-notice" title="Minimum notice (hours)">
            <input
              id="c-notice"
              type="number"
              min={0}
              className={input}
              value={Math.round((c.min_notice_min || 0) / 60)}
              onChange={(e) =>
                set({ min_notice_min: Number(e.target.value) * 60 })
              }
            />
          </Field>
          <Field id="c-ahead" title="Book up to (days ahead)">
            <input
              id="c-ahead"
              type="number"
              min={1}
              className={input}
              value={c.max_days_ahead}
              onChange={(e) => num('max_days_ahead', e.target.value)}
            />
          </Field>
        </div>
        <Field title="Team members who take these bookings">
          <div className="space-y-1 rounded-lg border border-slate-200 p-2">
            {team.map((m) => (
              <label
                key={m.id}
                className="flex items-center gap-2 text-sm text-slate-700"
              >
                <input
                  type="checkbox"
                  checked={(c.member_ids || []).includes(m.id)}
                  onChange={(e) =>
                    set({
                      member_ids: e.target.checked
                        ? [...(c.member_ids || []), m.id]
                        : (c.member_ids || []).filter((x) => x !== m.id),
                    })
                  }
                />
                {m.name}{' '}
                <span className="text-xs text-slate-400">{m.email}</span>
              </label>
            ))}
          </div>
        </Field>
        {(c.member_ids || []).length > 1 && (
          <Field id="c-assign" title="When several people take bookings">
            <select
              id="c-assign"
              className={input}
              value={c.assignment}
              onChange={(e) =>
                set({ assignment: e.target.value as Calendar['assignment'] })
              }
            >
              <option value="round_robin">
                Share them out (round robin: whoever is free, fewest bookings
                first)
              </option>
              <option value="single">Only the first person</option>
            </select>
          </Field>
        )}
        <Field id="c-loc" title="Where">
          <select
            id="c-loc"
            className={input}
            value={c.location_type}
            onChange={(e) =>
              set({
                location_type: e.target.value as Calendar['location_type'],
              })
            }
          >
            {Object.entries(LOCATION_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {(c.location_type === 'in_person' ||
          c.location_type === 'custom_link') && (
          <Field
            id="c-locv"
            title={c.location_type === 'in_person' ? 'Address' : 'Meeting link'}
          >
            <input
              id="c-locv"
              className={input}
              value={c.location_value}
              placeholder={
                c.location_type === 'in_person'
                  ? 'Office 4, Main Boulevard, Lahore'
                  : 'https://zoom.us/j/…'
              }
              onChange={(e) => set({ location_value: e.target.value })}
            />
          </Field>
        )}
        <Field title="Questions for the guest">
          <div className="space-y-2">
            {(c.questions || []).map((q, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  className={input}
                  value={q.label}
                  placeholder="What would you like to discuss?"
                  aria-label={`Question ${i + 1}`}
                  onChange={(e) =>
                    set({
                      questions: (c.questions || []).map((x, j) =>
                        j === i ? { ...x, label: e.target.value } : x,
                      ),
                    })
                  }
                />
                <label className="flex shrink-0 items-center gap-1 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={q.required}
                    onChange={(e) =>
                      set({
                        questions: (c.questions || []).map((x, j) =>
                          j === i ? { ...x, required: e.target.checked } : x,
                        ),
                      })
                    }
                  />
                  Required
                </label>
                <button
                  type="button"
                  className="oc-icon-btn p-1.5"
                  aria-label="Remove question"
                  onClick={() =>
                    set({
                      questions: (c.questions || []).filter((_, j) => j !== i),
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-xs font-medium text-amber-700 hover:underline"
              onClick={() =>
                set({
                  questions: [
                    ...(c.questions || []),
                    {
                      id: `q${Date.now()}`,
                      label: '',
                      required: false,
                      multiline: true,
                    },
                  ],
                })
              }
            >
              + Add a question
            </button>
          </div>
        </Field>
        <Field
          title="Reminders"
          hint="SMS reminders use your default SMS provider from Campaigns."
        >
          <div className="space-y-2">
            {(c.reminders || []).map((r, i) => (
              <div key={i} className="flex items-center gap-2">
                <select
                  className={input}
                  value={r.minutes}
                  aria-label="When"
                  onChange={(e) =>
                    set({
                      reminders: (c.reminders || []).map((x, j) =>
                        j === i ? { ...x, minutes: Number(e.target.value) } : x,
                      ),
                    })
                  }
                >
                  {[
                    [15, '15 minutes'],
                    [30, '30 minutes'],
                    [60, '1 hour'],
                    [120, '2 hours'],
                    [1440, '1 day'],
                    [2880, '2 days'],
                  ].map(([m, l]) => (
                    <option key={m} value={m}>
                      {l} before
                    </option>
                  ))}
                </select>
                <select
                  className={input}
                  value={r.channel}
                  aria-label="By"
                  onChange={(e) =>
                    set({
                      reminders: (c.reminders || []).map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              channel: e.target.value as Reminder['channel'],
                            }
                          : x,
                      ),
                    })
                  }
                >
                  <option value="email">by email</option>
                  <option value="sms">by SMS</option>
                </select>
                <button
                  type="button"
                  className="oc-icon-btn p-1.5"
                  aria-label="Remove reminder"
                  onClick={() =>
                    set({
                      reminders: (c.reminders || []).filter((_, j) => j !== i),
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {(c.reminders || []).length < 5 && (
              <button
                type="button"
                className="text-xs font-medium text-amber-700 hover:underline"
                onClick={() =>
                  set({
                    reminders: [
                      ...(c.reminders || []),
                      { minutes: 60, channel: 'email' },
                    ],
                  })
                }
              >
                + Add a reminder
              </button>
            )}
          </div>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={c.require_phone}
            onChange={(e) => set({ require_phone: e.target.checked })}
          />{' '}
          Ask for a phone number
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={!c.auto_confirm}
            onChange={(e) => set({ auto_confirm: !e.target.checked })}
          />{' '}
          I confirm each booking myself
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={c.active}
            onChange={(e) => set({ active: e.target.checked })}
          />{' '}
          Booking page is on
        </label>
        <Field id="c-color" title="Colour">
          <input
            id="c-color"
            type="color"
            className="h-9 w-16 rounded border border-slate-200"
            value={c.color}
            onChange={(e) => set({ color: e.target.value })}
          />
        </Field>
        {cal && (
          <Field
            id="c-slug"
            title="Link name"
            hint={`${cal.booking_url.replace(/[^/]+$/, '')}${c.slug}`}
          >
            <input
              id="c-slug"
              className={input}
              value={c.slug}
              onChange={(e) => set({ slug: e.target.value })}
            />
          </Field>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex gap-2">
          <button
            type="button"
            className={btnPrimary}
            onClick={() => void save()}
          >
            Save
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Drawer>
  );
}

function CalendarsTab({
  authFetch,
  calendars,
  team,
  canManage,
  reload,
}: {
  authFetch: AuthFetch;
  calendars: Calendar[];
  team: Member[];
  canManage: boolean;
  reload: () => void;
}) {
  const [editing, setEditing] = useState<Calendar | null | 'new'>(null);
  const [copied, setCopied] = useState('');
  const copy = (text: string, key: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(''), 1500);
  };
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="text-base font-semibold text-slate-900">Calendars</h2>
          <p className="text-sm text-slate-500">
            Each calendar is a type of meeting with its own booking page.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setEditing('new')}
          >
            <Plus size={15} /> New calendar
          </button>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {calendars.map((c) => (
          <div
            key={c.id}
            className="rounded-xl border border-slate-200 bg-white p-4"
            style={{ borderTop: `4px solid ${c.color}` }}
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">{c.name}</p>
                <p className="text-sm text-slate-500">
                  {c.duration_min} min · {c.member_ids.length}{' '}
                  {c.member_ids.length === 1 ? 'person' : 'people'}
                  {!c.active && ' · off'}
                  {!c.auto_confirm && ' · confirm by hand'}
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() => setEditing(c)}
                >
                  Edit
                </button>
              )}
            </div>
            <div className="mt-3 flex gap-1">
              <code className="min-w-0 flex-1 truncate rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-700">
                {c.booking_url}
              </code>
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                aria-label={`Copy link for ${c.name}`}
                onClick={() => copy(c.booking_url, c.id)}
              >
                {copied === c.id ? '✓' : <Copy size={14} />}
              </button>
              <a
                className="oc-icon-btn p-1.5"
                href={c.booking_url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open booking page for ${c.name}`}
              >
                <ExternalLink size={14} />
              </a>
            </div>
            <button
              type="button"
              className="mt-2 text-xs font-medium text-amber-700 hover:underline"
              onClick={() =>
                copy(
                  `<iframe src="${c.booking_url}" style="width:100%;height:720px;border:0" title="${c.name.replace(/"/g, '')}"></iframe>`,
                  `e-${c.id}`,
                )
              }
            >
              {copied === `e-${c.id}`
                ? 'Embed code copied'
                : 'Copy code to embed on your website'}
            </button>
            {canManage && (
              <button
                type="button"
                className="ml-3 text-xs text-red-600 hover:underline"
                onClick={async () => {
                  if (
                    !window.confirm(
                      `Delete ${c.name}? Existing appointments are kept.`,
                    )
                  )
                    return;
                  await authFetch(`/api/calendars/${c.id}`, {
                    method: 'DELETE',
                  });
                  reload();
                }}
              >
                Delete
              </button>
            )}
          </div>
        ))}
        {!calendars.length && (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 md:col-span-2">
            No calendars yet. Create one, for example "Free consultation, 30
            minutes", and share its link.
          </div>
        )}
      </div>
      {editing && (
        <CalendarEditor
          authFetch={authFetch}
          cal={editing === 'new' ? null : editing}
          team={team}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

// ── Availability ─────────────────────────────────────────────────────────────
function AvailabilityTab({
  authFetch,
  team,
  meId,
  canManage,
  reload,
}: {
  authFetch: AuthFetch;
  team: Member[];
  meId: string;
  canManage: boolean;
  reload: () => void;
}) {
  const [who, setWho] = useState(meId);
  const member = team.find((m) => m.id === who);
  const [h, setH] = useState<StaffHours | null>(null);
  const [zones, setZones] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [offDate, setOffDate] = useState('');
  useEffect(() => {
    if (member)
      setH({
        ...member.hours,
        timezone: member.hours.configured
          ? member.hours.timezone
          : Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
  }, [member]);
  useEffect(() => {
    void authFetch('/api/calendars/timezones').then(
      async (r) => r.ok && setZones(await r.json()),
    );
  }, [authFetch]);
  if (!h) return <p className="p-6 text-sm text-slate-500">Loading…</p>;
  const setDay = (day: string, ranges: [string, string][]) =>
    setH({ ...h, hours: { ...h.hours, [day]: ranges } });
  const save = async () => {
    const url =
      who === meId ? '/api/calendars/my-hours' : `/api/calendars/hours/${who}`;
    const r = await authFetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(h),
    });
    if (r.ok) {
      setMsg({ kind: 'ok', text: 'Availability saved.' });
      reload();
    } else setMsg({ kind: 'error', text: await readError(r) });
  };
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold text-slate-900">
          Availability
        </h2>
        {canManage && (
          <select
            className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
            value={who}
            onChange={(e) => {
              setMsg(null);
              setWho(e.target.value);
            }}
            aria-label="Team member"
          >
            {team.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === meId ? `${m.name} (you)` : m.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {!member?.hours.configured && (
        <Notice kind="info">
          These are default hours (Monday to Friday, 9 to 5). Adjust them and
          save.
        </Notice>
      )}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="h-tz" title="Time zone">
            <select
              id="h-tz"
              className={input}
              value={h.timezone}
              onChange={(e) => setH({ ...h, timezone: e.target.value })}
            >
              {(zones.length ? zones : [h.timezone]).map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="h-link"
            title="Personal video meeting link"
            hint="Your Zoom, Google Meet or Teams room. Sent to guests when a calendar uses each person's link."
          >
            <input
              id="h-link"
              className={input}
              value={h.meeting_link}
              placeholder="https://meet.google.com/abc-defg-hij"
              onChange={(e) => setH({ ...h, meeting_link: e.target.value })}
            />
          </Field>
        </div>
        <div className="divide-y divide-slate-100">
          {DAYS.map(([key, name]) => {
            const ranges = h.hours[key] || [];
            return (
              <div
                key={key}
                className="flex flex-wrap items-center gap-3 py-2.5"
              >
                <label className="flex w-32 items-center gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={ranges.length > 0}
                    onChange={(e) =>
                      setDay(key, e.target.checked ? [['09:00', '17:00']] : [])
                    }
                  />
                  {name}
                </label>
                <div className="flex flex-1 flex-wrap gap-2">
                  {ranges.length ? (
                    ranges.map((r, i) => (
                      <div key={i} className="flex items-center gap-1">
                        <input
                          type="time"
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
                          value={r[0]}
                          aria-label={`${name} from`}
                          onChange={(e) =>
                            setDay(
                              key,
                              ranges.map((x, j) =>
                                j === i ? [e.target.value, x[1]] : x,
                              ),
                            )
                          }
                        />
                        <span className="text-slate-400">–</span>
                        <input
                          type="time"
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
                          value={r[1]}
                          aria-label={`${name} until`}
                          onChange={(e) =>
                            setDay(
                              key,
                              ranges.map((x, j) =>
                                j === i ? [x[0], e.target.value] : x,
                              ),
                            )
                          }
                        />
                        <button
                          type="button"
                          className="oc-icon-btn p-1"
                          aria-label="Remove hours"
                          onClick={() =>
                            setDay(
                              key,
                              ranges.filter((_, j) => j !== i),
                            )
                          }
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))
                  ) : (
                    <span className="text-sm text-slate-400">Unavailable</span>
                  )}
                  {ranges.length > 0 && ranges.length < 4 && (
                    <button
                      type="button"
                      className="text-xs font-medium text-amber-700 hover:underline"
                      onClick={() =>
                        setDay(key, [...ranges, ['18:00', '20:00']])
                      }
                    >
                      + hours
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <Field title="Days off">
          <div className="flex flex-wrap items-center gap-2">
            {Object.entries(h.overrides)
              .filter(([, r]) => !r.length)
              .map(([d]) => (
                <span
                  key={d}
                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700"
                >
                  {new Date(`${d}T12:00:00`).toLocaleDateString(undefined, {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                  <button
                    type="button"
                    aria-label={`Remove ${d}`}
                    onClick={() => {
                      const o = { ...h.overrides };
                      delete o[d];
                      setH({ ...h, overrides: o });
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            <input
              type="date"
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
              value={offDate}
              onChange={(e) => setOffDate(e.target.value)}
              aria-label="Add a day off"
            />
            <button
              type="button"
              className={btnGhost}
              disabled={!offDate}
              onClick={() => {
                setH({ ...h, overrides: { ...h.overrides, [offDate]: [] } });
                setOffDate('');
              }}
            >
              Add day off
            </button>
          </div>
        </Field>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => void save()}
        >
          Save availability
        </button>
      </div>
    </div>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────
type Tab = 'schedule' | 'calendars' | 'availability';

export function CalendarsSection({
  authFetch,
  meId,
  role,
  canEdit,
}: {
  authFetch: AuthFetch;
  meId: string;
  role: string;
  canEdit: boolean;
}) {
  const [tab, setTab] = useState<Tab>('schedule');
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [team, setTeam] = useState<Member[]>([]);
  const canManage = canEdit && ['admin', 'supervisor'].includes(role);
  const load = useCallback(async () => {
    const [c, t] = await Promise.all([
      authFetch('/api/calendars'),
      authFetch('/api/calendars/team'),
    ]);
    if (c.ok) setCalendars(await c.json());
    if (t.ok) setTeam(await t.json());
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="h-full w-full min-w-0 flex-1 overflow-auto">
      <div className="border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="flex gap-1 overflow-x-auto">
          {(
            [
              ['schedule', 'Schedule', <CalendarDays key="i" size={15} />],
              ['calendars', 'Calendars', null],
              ['availability', 'Availability', null],
            ] as [Tab, string, ReactNode][]
          ).map(([k, l]) => (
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
      </div>
      {tab === 'schedule' && (
        <Schedule
          authFetch={authFetch}
          calendars={calendars}
          team={team}
          canEdit={canEdit}
          meId={meId}
        />
      )}
      {tab === 'calendars' && (
        <CalendarsTab
          authFetch={authFetch}
          calendars={calendars}
          team={team}
          canManage={canManage}
          reload={load}
        />
      )}
      {tab === 'availability' && (
        <AvailabilityTab
          authFetch={authFetch}
          team={team}
          meId={meId}
          canManage={canManage}
          reload={load}
        />
      )}
    </div>
  );
}
