import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Circle,
  GripVertical,
  Plus,
  Search,
  Settings2,
  Trash2,
  Trophy,
  X,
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

// ─── Types ──────────────────────────────────────────────────────────────────────
interface Stage {
  id: string;
  name: string;
  probability: number;
  color: string;
  position: number;
}
interface Pipeline {
  id: string;
  name: string;
  currency: string;
  stages: Stage[];
}
export interface Opportunity {
  id: string;
  pipeline_id: string;
  stage_id: string;
  visitor_id: string | null;
  name: string;
  value_minor: number;
  status: 'open' | 'won' | 'lost';
  lost_reason: string | null;
  owner_id: string | null;
  owner_name: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  source: string;
  expected_close: string | null;
  notes: string;
  position: number;
  currency: string;
  next_task_due: string | null;
  open_tasks: number;
  created_at: string;
}
interface Task {
  id: string;
  title: string;
  due_at: string | null;
  done_at: string | null;
  assigned_to: string | null;
  assignee_name?: string | null;
  opportunity_id: string | null;
  opportunity_name?: string | null;
  contact_name?: string | null;
}
interface Activity {
  id: string;
  kind: string;
  body: string;
  agent_name: string | null;
  created_at: string;
}
interface Detail extends Opportunity {
  contact: Contact | null;
  activities: Activity[];
  tasks: Task[];
}
interface Contact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  tags: string[];
}
interface Summary {
  currency: string;
  open_value: number;
  weighted_value: number;
  open_count: number;
  won_this_month: number;
  won_count: number;
  win_rate: number | null;
  tasks_overdue: number;
  tasks_due_today: number;
}
interface Agent {
  id: string;
  name: string;
}

const COLOR: Record<string, string> = {
  slate: 'bg-slate-400',
  sky: 'bg-sky-500',
  indigo: 'bg-indigo-500',
  violet: 'bg-violet-500',
  amber: 'bg-amber-500',
  emerald: 'bg-emerald-500',
  rose: 'bg-rose-500',
  teal: 'bg-teal-500',
};

// ─── Helpers (exported for tests) ───────────────────────────────────────────────
export function money(minor: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: minor % 100 ? 2 : 0,
    }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

/** Groups deals by stage, in board order, with each column's total value. */
export function boardColumns(stages: Stage[], opps: Opportunity[]) {
  return stages.map((s) => {
    const deals = opps
      .filter((o) => o.stage_id === s.id && o.status === 'open')
      .sort((a, b) => a.position - b.position);
    return {
      stage: s,
      deals,
      total: deals.reduce((sum, d) => sum + d.value_minor, 0),
    };
  });
}

/** A position between two neighbours, for dropping a card at an index. */
export function positionAt(deals: { position: number }[], index: number) {
  const before = deals[index - 1]?.position;
  const after = deals[index]?.position;
  if (before == null && after == null) return 0;
  if (before == null) return after! - 1;
  if (after == null) return before + 1;
  return (before + after) / 2;
}

export function dueLabel(due: string | null, now = Date.now()) {
  if (!due) return null;
  const d = new Date(due);
  const days = Math.floor(
    (new Date(d.toDateString()).getTime() -
      new Date(new Date(now).toDateString()).getTime()) /
      86_400_000,
  );
  if (days < 0) return { text: `Overdue ${-days}d`, tone: 'text-red-600' };
  if (days === 0) return { text: 'Today', tone: 'text-amber-600' };
  if (days === 1) return { text: 'Tomorrow', tone: 'text-slate-600' };
  return {
    text: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    tone: 'text-slate-500',
  };
}

const initials = (n: string | null) =>
  (n || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

// ─── Section ────────────────────────────────────────────────────────────────────
type Tab = 'board' | 'list' | 'tasks' | 'contacts' | 'settings';

export function CrmSection({
  authFetch,
  canEdit,
  meId,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  meId: string;
}) {
  const [tab, setTab] = useState<Tab>('board');
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [pid, setPid] = useState('');
  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [status, setStatus] = useState<'open' | 'won' | 'lost'>('open');
  const [q, setQ] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newDeal, setNewDeal] = useState<string | null>(null);
  const [error, setError] = useState('');
  const pipeline = pipelines.find((p) => p.id === pid);

  const loadPipelines = useCallback(async () => {
    const list = await api<Pipeline[]>(authFetch, '/api/crm/pipelines');
    setPipelines(list);
    setPid((cur) => (list.some((p) => p.id === cur) ? cur : list[0]?.id || ''));
  }, [authFetch]);
  const loadDeals = useCallback(async () => {
    if (!pid) return;
    const qs = new URLSearchParams({
      pipeline_id: pid,
      status,
      ...(q ? { q } : {}),
    });
    const [list, sum] = await Promise.all([
      api<Opportunity[]>(authFetch, `/api/crm/opportunities?${qs}`),
      api<Summary>(authFetch, `/api/crm/summary?pipeline_id=${pid}`),
    ]);
    setOpps(list);
    setSummary(sum);
  }, [authFetch, pid, status, q]);

  useEffect(() => {
    void loadPipelines().catch((e) => setError((e as Error).message));
    void api<Agent[]>(authFetch, '/api/chat/people')
      .then(setAgents)
      .catch(() => {});
  }, [authFetch, loadPipelines]);
  useEffect(() => {
    const t = setTimeout(
      () => void loadDeals().catch((e) => setError((e as Error).message)),
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [loadDeals, q]);

  const move = async (deal: Opportunity, stageId: string, position: number) => {
    setOpps((list) =>
      list.map((o) =>
        o.id === deal.id ? { ...o, stage_id: stageId, position } : o,
      ),
    );
    try {
      await api(authFetch, `/api/crm/opportunities/${deal.id}`, 'PATCH', {
        stage_id: stageId,
        position,
      });
      void loadDeals();
    } catch (e) {
      setError((e as Error).message);
      void loadDeals();
    }
  };

  const tabs: [Tab, string][] = [
    ['board', 'Board'],
    ['list', 'List'],
    ['tasks', 'Tasks'],
    ['contacts', 'Contacts'],
    ...(canEdit ? ([['settings', 'Pipelines']] as [Tab, string][]) : []),
  ];
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-6 py-3">
        <h1 className="text-lg font-semibold text-slate-900">CRM</h1>
        <div className="flex rounded-lg border border-slate-200 p-0.5 text-sm">
          {tabs.map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-md px-3 py-1 ${tab === k ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              {l}
            </button>
          ))}
        </div>
        {(tab === 'board' || tab === 'list') && (
          <>
            <select
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm"
              value={pid}
              onChange={(e) => setPid(e.target.value)}
              aria-label="Pipeline"
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search
                size={14}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2 text-sm"
                placeholder="Search deals"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search deals"
              />
            </div>
            {tab === 'list' && (
              <select
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm"
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
                aria-label="Status"
              >
                <option value="open">Open</option>
                <option value="won">Won</option>
                <option value="lost">Lost</option>
              </select>
            )}
            {canEdit && (
              <button
                type="button"
                className={`${btnPrimary} ml-auto`}
                onClick={() => setNewDeal(pipeline?.stages[0]?.id || '')}
              >
                <Plus size={15} /> New deal
              </button>
            )}
          </>
        )}
      </div>
      {error && (
        <div className="px-6 pt-3">
          <Notice kind="error">
            {error}{' '}
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => setError('')}
            >
              Dismiss
            </button>
          </Notice>
        </div>
      )}

      {(tab === 'board' || tab === 'list') && summary && (
        <div className="flex flex-wrap gap-x-8 gap-y-1 border-b border-slate-100 bg-white px-6 py-2 text-sm">
          <span className="text-slate-500">
            Open pipeline{' '}
            <b className="text-slate-900">
              {money(summary.open_value, summary.currency)}
            </b>{' '}
            ({summary.open_count})
          </span>
          <span className="text-slate-500">
            Weighted{' '}
            <b className="text-slate-900">
              {money(summary.weighted_value, summary.currency)}
            </b>
          </span>
          <span className="text-slate-500">
            Won this month{' '}
            <b className="text-emerald-700">
              {money(summary.won_this_month, summary.currency)}
            </b>{' '}
            ({summary.won_count})
          </span>
          {summary.win_rate != null && (
            <span className="text-slate-500">
              Win rate <b className="text-slate-900">{summary.win_rate}%</b>
            </span>
          )}
          {(summary.tasks_overdue > 0 || summary.tasks_due_today > 0) && (
            <button
              type="button"
              className="text-amber-700 underline"
              onClick={() => setTab('tasks')}
            >
              {summary.tasks_overdue} overdue · {summary.tasks_due_today} due
              today
            </button>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'board' && pipeline && (
          <Board
            pipeline={pipeline}
            opps={opps}
            canEdit={canEdit}
            onOpen={setOpenId}
            onMove={move}
            onAdd={(stageId) => setNewDeal(stageId)}
          />
        )}
        {tab === 'list' && (
          <DealList opps={opps} pipeline={pipeline} onOpen={setOpenId} />
        )}
        {tab === 'tasks' && (
          <TaskList
            authFetch={authFetch}
            agents={agents}
            meId={meId}
            canEdit={canEdit}
            onOpenDeal={setOpenId}
          />
        )}
        {tab === 'contacts' && (
          <ContactsTab
            authFetch={authFetch}
            canEdit={canEdit}
            onOpenDeal={setOpenId}
          />
        )}
        {tab === 'settings' && (
          <PipelineSettings
            authFetch={authFetch}
            pipelines={pipelines}
            onChanged={loadPipelines}
          />
        )}
      </div>

      {newDeal !== null && pipeline && (
        <NewDeal
          authFetch={authFetch}
          pipeline={pipeline}
          stageId={newDeal}
          agents={agents}
          meId={meId}
          onClose={() => setNewDeal(null)}
          onCreated={(id) => {
            setNewDeal(null);
            void loadDeals();
            setOpenId(id);
          }}
        />
      )}
      {openId && (
        <DealDrawer
          authFetch={authFetch}
          id={openId}
          pipelines={pipelines}
          agents={agents}
          canEdit={canEdit}
          onClose={() => setOpenId(null)}
          onChanged={() => void loadDeals()}
        />
      )}
    </div>
  );
}

// ─── Board ──────────────────────────────────────────────────────────────────────
function Board({
  pipeline,
  opps,
  canEdit,
  onOpen,
  onMove,
  onAdd,
}: {
  pipeline: Pipeline;
  opps: Opportunity[];
  canEdit: boolean;
  onOpen: (id: string) => void;
  onMove: (d: Opportunity, stageId: string, pos: number) => void;
  onAdd: (stageId: string) => void;
}) {
  const [drag, setDrag] = useState<Opportunity | null>(null);
  const [over, setOver] = useState<{ stage: string; index: number } | null>(
    null,
  );
  const cols = useMemo(
    () => boardColumns(pipeline.stages, opps),
    [pipeline.stages, opps],
  );
  const drop = (stageId: string, deals: Opportunity[], index: number) => {
    if (!drag) return;
    const others = deals.filter((d) => d.id !== drag.id);
    onMove(drag, stageId, positionAt(others, Math.min(index, others.length)));
    setDrag(null);
    setOver(null);
  };
  return (
    <div className="flex h-full gap-3 p-4">
      {cols.map(({ stage, deals, total }) => (
        <div
          key={stage.id}
          className={`flex w-72 shrink-0 flex-col rounded-xl border ${over?.stage === stage.id ? 'border-amber-400 bg-amber-50/50' : 'border-slate-200 bg-slate-50'}`}
          onDragOver={(e) => {
            if (drag) {
              e.preventDefault();
              if (over?.stage !== stage.id)
                setOver({ stage: stage.id, index: deals.length });
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            drop(
              stage.id,
              deals,
              over?.stage === stage.id ? over.index : deals.length,
            );
          }}
        >
          <div className="flex items-center gap-2 px-3 py-2.5">
            <span
              className={`h-2 w-2 rounded-full ${COLOR[stage.color] || COLOR.slate}`}
            />
            <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">
              {stage.name}
            </p>
            <span className="text-xs text-slate-500">{deals.length}</span>
          </div>
          <p className="px-3 pb-2 text-xs text-slate-500">
            {money(total, pipeline.currency)} · {stage.probability}%
          </p>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
            {deals.map((d, i) => {
              const due = dueLabel(d.next_task_due);
              return (
                <div
                  key={d.id}
                  draggable={canEdit}
                  onDragStart={() => setDrag(d)}
                  onDragEnd={() => {
                    setDrag(null);
                    setOver(null);
                  }}
                  onDragOver={(e) => {
                    if (drag) {
                      e.preventDefault();
                      e.stopPropagation();
                      setOver({ stage: stage.id, index: i });
                    }
                  }}
                  onClick={() => onOpen(d.id)}
                  className={`group cursor-pointer rounded-lg border bg-white p-3 shadow-sm transition hover:border-slate-300 ${over?.stage === stage.id && over.index === i && drag && drag.id !== d.id ? 'border-t-2 border-t-amber-400' : 'border-slate-200'} ${drag?.id === d.id ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-start gap-1.5">
                    {canEdit && (
                      <GripVertical
                        size={14}
                        className="mt-0.5 shrink-0 text-slate-300 group-hover:text-slate-400"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {d.name}
                      </p>
                      {d.contact_name && (
                        <p className="truncate text-xs text-slate-500">
                          {d.contact_name}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-800">
                      {money(d.value_minor, d.currency)}
                    </span>
                    {due && (
                      <span className={`flex items-center gap-0.5 ${due.tone}`}>
                        <CalendarClock size={11} />
                        {due.text}
                      </span>
                    )}
                    {d.owner_name && (
                      <span
                        className="ml-auto flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[9px] font-semibold text-slate-700"
                        title={d.owner_name}
                      >
                        {initials(d.owner_name)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {canEdit && (
              <button
                type="button"
                className="flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-xs text-slate-500 hover:bg-slate-100"
                onClick={() => onAdd(stage.id)}
              >
                <Plus size={13} /> Add deal
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function DealList({
  opps,
  pipeline,
  onOpen,
}: {
  opps: Opportunity[];
  pipeline?: Pipeline;
  onOpen: (id: string) => void;
}) {
  const stageName = (id: string) =>
    pipeline?.stages.find((s) => s.id === id)?.name || '';
  return (
    <div className="p-4">
      <table className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2.5">Deal</th>
            <th className="px-3 py-2.5">Contact</th>
            <th className="px-3 py-2.5">Stage</th>
            <th className="px-3 py-2.5 text-right">Value</th>
            <th className="px-3 py-2.5">Owner</th>
            <th className="px-3 py-2.5">Expected close</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {opps.map((o) => (
            <tr
              key={o.id}
              className="cursor-pointer hover:bg-slate-50"
              onClick={() => onOpen(o.id)}
            >
              <td className="px-4 py-2.5 font-medium text-slate-900">
                {o.name}
                {o.status !== 'open' && (
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-xs ${o.status === 'won' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}
                  >
                    {o.status === 'won' ? 'Won' : 'Lost'}
                  </span>
                )}
              </td>
              <td className="px-3 py-2.5 text-slate-600">
                {o.contact_name || '–'}
              </td>
              <td className="px-3 py-2.5 text-slate-600">
                {stageName(o.stage_id)}
              </td>
              <td className="px-3 py-2.5 text-right font-medium">
                {money(o.value_minor, o.currency)}
              </td>
              <td className="px-3 py-2.5 text-slate-600">
                {o.owner_name || '–'}
              </td>
              <td className="px-3 py-2.5 text-slate-600">
                {o.expected_close
                  ? new Date(o.expected_close).toLocaleDateString()
                  : '–'}
              </td>
            </tr>
          ))}
          {!opps.length && (
            <tr>
              <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                No deals here yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ─── New deal ───────────────────────────────────────────────────────────────────
function ContactPicker({
  authFetch,
  value,
  onChange,
}: {
  authFetch: AuthFetch;
  value: Contact | null;
  onChange: (
    c: Contact | null,
    draft?: { name: string; email: string; phone: string },
  ) => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Contact[]>([]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ name: '', email: '', phone: '' });
  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(
      () =>
        void api<Contact[]>(
          authFetch,
          `/api/crm/contacts?q=${encodeURIComponent(q)}&limit=8`,
        )
          .then(setHits)
          .catch(() => {}),
      200,
    );
    return () => clearTimeout(t);
  }, [authFetch, q]);
  if (value)
    return (
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
        <span className="min-w-0 flex-1 truncate">
          {value.name}
          <span className="ml-2 text-xs text-slate-500">
            {value.email || value.phone}
          </span>
        </span>
        <button
          type="button"
          aria-label="Remove contact"
          onClick={() => onChange(null)}
        >
          <X size={14} />
        </button>
      </div>
    );
  if (creating)
    return (
      <div className="grid gap-2 sm:grid-cols-3">
        {(['name', 'email', 'phone'] as const).map((k) => (
          <input
            key={k}
            className={input}
            placeholder={
              k === 'name' ? 'Name' : k === 'email' ? 'Email' : 'Phone'
            }
            value={draft[k]}
            onChange={(e) => {
              const d = { ...draft, [k]: e.target.value };
              setDraft(d);
              onChange(null, d);
            }}
            aria-label={`New contact ${k}`}
          />
        ))}
      </div>
    );
  return (
    <div className="relative">
      <input
        className={input}
        placeholder="Search contacts by name, email or phone"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Search contacts"
      />
      {(hits.length > 0 || q.length >= 2) && (
        <div className="oc-popover absolute z-10 mt-1 w-full rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
          {hits.map((c) => (
            <button
              key={c.id}
              type="button"
              className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50"
              onClick={() => {
                onChange(c);
                setQ('');
              }}
            >
              {c.name}{' '}
              <span className="text-xs text-slate-500">
                {c.email || c.phone}
              </span>
            </button>
          ))}
          <button
            type="button"
            className="block w-full rounded px-2 py-1.5 text-left text-sm text-amber-700 hover:bg-slate-50"
            onClick={() => {
              setCreating(true);
              setDraft({ ...draft, name: q });
              onChange(null, { ...draft, name: q });
            }}
          >
            + New contact “{q}”
          </button>
        </div>
      )}
    </div>
  );
}

function NewDeal({
  authFetch,
  pipeline,
  stageId,
  agents,
  meId,
  onClose,
  onCreated,
}: {
  authFetch: AuthFetch;
  pipeline: Pipeline;
  stageId: string;
  agents: Agent[];
  meId: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [f, setF] = useState({
    name: '',
    value: '',
    stage_id: stageId || pipeline.stages[0]?.id || '',
    owner_id: meId,
    expected_close: '',
    source: '',
  });
  const [contact, setContact] = useState<Contact | null>(null);
  const [draft, setDraft] = useState<{
    name: string;
    email: string;
    phone: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="New deal" onClose={onClose}>
      <div className="space-y-3">
        <Field title="Contact">
          <ContactPicker
            authFetch={authFetch}
            value={contact}
            onChange={(c, d) => {
              setContact(c);
              setDraft(d || null);
            }}
          />
        </Field>
        <Field
          id="nd-name"
          title="Deal name"
          hint={
            contact || draft?.name
              ? 'Leave blank to use the contact’s name'
              : undefined
          }
        >
          <input
            id="nd-name"
            className={input}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="nd-value" title={`Value (${pipeline.currency})`}>
            <input
              id="nd-value"
              className={input}
              inputMode="decimal"
              value={f.value}
              onChange={(e) => setF({ ...f, value: e.target.value })}
            />
          </Field>
          <Field id="nd-stage" title="Stage">
            <select
              id="nd-stage"
              className={input}
              value={f.stage_id}
              onChange={(e) => setF({ ...f, stage_id: e.target.value })}
            >
              {pipeline.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="nd-owner" title="Owner">
            <select
              id="nd-owner"
              className={input}
              value={f.owner_id}
              onChange={(e) => setF({ ...f, owner_id: e.target.value })}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="nd-close" title="Expected close">
            <input
              id="nd-close"
              type="date"
              className={input}
              value={f.expected_close}
              onChange={(e) => setF({ ...f, expected_close: e.target.value })}
            />
          </Field>
        </div>
        <Field
          id="nd-source"
          title="Source (optional)"
          hint="e.g. Website, Referral, Facebook"
        >
          <input
            id="nd-source"
            className={input}
            value={f.source}
            onChange={(e) => setF({ ...f, source: e.target.value })}
          />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button
          type="button"
          className={btnPrimary}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              const o = await api<Opportunity>(
                authFetch,
                '/api/crm/opportunities',
                'POST',
                {
                  ...f,
                  pipeline_id: pipeline.id,
                  visitor_id: contact?.id,
                  contact: !contact && draft ? draft : undefined,
                },
              );
              onCreated(o.id);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Create deal
        </button>
      </div>
    </Modal>
  );
}

// ─── Deal drawer ────────────────────────────────────────────────────────────────
function TagEditor({
  authFetch,
  contact,
  canEdit,
  onSaved,
}: {
  authFetch: AuthFetch;
  contact: Contact;
  canEdit: boolean;
  onSaved: (c: Contact) => void;
}) {
  const [val, setVal] = useState('');
  const save = async (tags: string[]) =>
    onSaved(
      await api<Contact>(
        authFetch,
        `/api/crm/contacts/${contact.id}/tags`,
        'PUT',
        { tags },
      ),
    );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {contact.tags.map((t) => (
        <span
          key={t}
          className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700"
        >
          {t}
          {canEdit && (
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={() => void save(contact.tags.filter((x) => x !== t))}
            >
              <X size={11} />
            </button>
          )}
        </span>
      ))}
      {canEdit && (
        <input
          className="w-28 rounded-md border border-dashed border-slate-300 bg-transparent px-2 py-0.5 text-xs"
          placeholder="+ tag"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && val.trim()) {
              e.preventDefault();
              void save([...contact.tags, val]);
              setVal('');
            }
          }}
          aria-label="Add tag"
        />
      )}
    </div>
  );
}

function DealDrawer({
  authFetch,
  id,
  pipelines,
  agents,
  canEdit,
  onClose,
  onChanged,
}: {
  authFetch: AuthFetch;
  id: string;
  pipelines: Pipeline[];
  agents: Agent[];
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [note, setNote] = useState('');
  const [task, setTask] = useState({ title: '', due_at: '' });
  const [error, setError] = useState('');
  const load = useCallback(
    async () =>
      setD(await api<Detail>(authFetch, `/api/crm/opportunities/${id}`)),
    [authFetch, id],
  );
  useEffect(() => {
    void load().catch((e) => setError((e as Error).message));
  }, [load]);
  const patch = async (body: Record<string, unknown>) => {
    setError('');
    try {
      await api(authFetch, `/api/crm/opportunities/${id}`, 'PATCH', body);
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const pipeline = pipelines.find((p) => p.id === d?.pipeline_id);
  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/20"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-lg flex-col overflow-y-auto bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
          <p className="mr-auto font-semibold text-slate-900">Deal</p>
          {canEdit && d && (
            <button
              type="button"
              className={btnGhost}
              aria-label="Delete deal"
              onClick={async () => {
                if (window.confirm(`Delete “${d.name}”?`)) {
                  await api(
                    authFetch,
                    `/api/crm/opportunities/${id}`,
                    'DELETE',
                  );
                  onChanged();
                  onClose();
                }
              }}
            >
              <Trash2 size={15} />
            </button>
          )}
          <button
            type="button"
            className="oc-icon-btn p-1.5"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        {error && (
          <div className="px-5 pt-3">
            <Notice kind="error">{error}</Notice>
          </div>
        )}
        {d && (
          <div className="space-y-5 p-5">
            <div>
              <input
                className="w-full rounded-md border border-transparent px-1 text-lg font-semibold text-slate-900 hover:border-slate-200 focus:border-slate-300"
                defaultValue={d.name}
                disabled={!canEdit}
                onBlur={(e) =>
                  e.target.value !== d.name &&
                  void patch({ name: e.target.value })
                }
                aria-label="Deal name"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {d.status === 'open' ? (
                  canEdit && (
                    <>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700"
                        onClick={() => void patch({ status: 'won' })}
                      >
                        <Trophy size={14} /> Won
                      </button>
                      <button
                        type="button"
                        className={btnGhost}
                        onClick={() => {
                          const r = window.prompt(
                            'Why was it lost? (optional)',
                          );
                          if (r !== null)
                            void patch({ status: 'lost', lost_reason: r });
                        }}
                      >
                        Lost
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${d.status === 'won' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}
                    >
                      {d.status === 'won'
                        ? 'Won'
                        : `Lost${d.lost_reason ? `: ${d.lost_reason}` : ''}`}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        className={btnGhost}
                        onClick={() => void patch({ status: 'open' })}
                      >
                        Reopen
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field id="dd-value" title={`Value (${d.currency})`}>
                <input
                  id="dd-value"
                  className={input}
                  disabled={!canEdit}
                  defaultValue={(d.value_minor / 100).toString()}
                  onBlur={(e) =>
                    Math.round(Number(e.target.value) * 100) !==
                      d.value_minor && void patch({ value: e.target.value })
                  }
                />
              </Field>
              <Field id="dd-stage" title="Stage">
                <select
                  id="dd-stage"
                  className={input}
                  disabled={!canEdit}
                  value={d.stage_id}
                  onChange={(e) => void patch({ stage_id: e.target.value })}
                >
                  {pipeline?.stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="dd-owner" title="Owner">
                <select
                  id="dd-owner"
                  className={input}
                  disabled={!canEdit}
                  value={d.owner_id || ''}
                  onChange={(e) =>
                    void patch({ owner_id: e.target.value || null })
                  }
                >
                  <option value="">Nobody</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="dd-close" title="Expected close">
                <input
                  id="dd-close"
                  type="date"
                  className={input}
                  disabled={!canEdit}
                  defaultValue={d.expected_close?.slice(0, 10) || ''}
                  onBlur={(e) =>
                    e.target.value !== (d.expected_close?.slice(0, 10) || '') &&
                    void patch({ expected_close: e.target.value || null })
                  }
                />
              </Field>
            </div>
            {d.contact && (
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-900">
                  {d.contact.name}
                </p>
                <p className="mb-2 text-xs text-slate-500">
                  {[d.contact.email, d.contact.phone]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <TagEditor
                  authFetch={authFetch}
                  contact={d.contact}
                  canEdit={canEdit}
                  onSaved={(c) => setD({ ...d, contact: c })}
                />
              </div>
            )}
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-900">Tasks</p>
              <ul className="space-y-1.5">
                {d.tasks.map((t) => {
                  const due = dueLabel(t.due_at);
                  return (
                    <li key={t.id} className="flex items-center gap-2 text-sm">
                      <button
                        type="button"
                        disabled={!canEdit}
                        aria-label={t.done_at ? 'Mark not done' : 'Mark done'}
                        onClick={async () => {
                          await api(
                            authFetch,
                            `/api/crm/tasks/${t.id}`,
                            'PATCH',
                            { done: !t.done_at },
                          );
                          await load();
                          onChanged();
                        }}
                      >
                        {t.done_at ? (
                          <CheckCircle2
                            size={16}
                            className="text-emerald-600"
                          />
                        ) : (
                          <Circle size={16} className="text-slate-400" />
                        )}
                      </button>
                      <span
                        className={`min-w-0 flex-1 truncate ${t.done_at ? 'text-slate-400 line-through' : 'text-slate-800'}`}
                      >
                        {t.title}
                      </span>
                      {due && !t.done_at && (
                        <span className={`text-xs ${due.tone}`}>
                          {due.text}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              {canEdit && (
                <div className="mt-2 flex gap-2">
                  <input
                    className={input}
                    placeholder="New task, e.g. Call back"
                    value={task.title}
                    onChange={(e) =>
                      setTask({ ...task, title: e.target.value })
                    }
                    aria-label="New task"
                  />
                  <input
                    type="datetime-local"
                    className={`${input} w-48`}
                    value={task.due_at}
                    onChange={(e) =>
                      setTask({ ...task, due_at: e.target.value })
                    }
                    aria-label="Due"
                  />
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={!task.title.trim()}
                    onClick={async () => {
                      await api(authFetch, '/api/crm/tasks', 'POST', {
                        opportunity_id: id,
                        title: task.title,
                        due_at: task.due_at
                          ? new Date(task.due_at).toISOString()
                          : null,
                      });
                      setTask({ title: '', due_at: '' });
                      await load();
                      onChanged();
                    }}
                  >
                    Add
                  </button>
                </div>
              )}
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-900">
                Timeline
              </p>
              {canEdit && (
                <div className="mb-3 flex gap-2">
                  <textarea
                    rows={2}
                    className={input}
                    placeholder="Add a note…"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    aria-label="Note"
                  />
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={!note.trim()}
                    onClick={async () => {
                      setD(
                        await api<Detail>(
                          authFetch,
                          `/api/crm/opportunities/${id}/notes`,
                          'POST',
                          { body: note },
                        ),
                      );
                      setNote('');
                    }}
                  >
                    Save
                  </button>
                </div>
              )}
              <ul className="space-y-3">
                {d.activities.map((a) => (
                  <li key={a.id} className="border-l-2 border-slate-200 pl-3">
                    <p
                      className={`whitespace-pre-wrap text-sm ${a.kind === 'note' ? 'text-slate-800' : 'text-slate-600'}`}
                    >
                      {a.body}
                    </p>
                    <p className="text-xs text-slate-400">
                      {a.agent_name || 'System'} ·{' '}
                      {new Date(a.created_at).toLocaleString()}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

// ─── Tasks tab ──────────────────────────────────────────────────────────────────
function TaskList({
  authFetch,
  agents,
  meId,
  canEdit,
  onOpenDeal,
}: {
  authFetch: AuthFetch;
  agents: Agent[];
  meId: string;
  canEdit: boolean;
  onOpenDeal: (id: string) => void;
}) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [f, setF] = useState({ title: '', due_at: '', assigned_to: meId });
  const load = useCallback(
    async () =>
      setTasks(
        await api<Task[]>(
          authFetch,
          `/api/crm/tasks?scope=${scope}&status=${status}`,
        ),
      ),
    [authFetch, scope, status],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="mx-auto max-w-3xl p-6">
      <div className="mb-4 flex flex-wrap gap-2">
        <select
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm"
          value={scope}
          onChange={(e) => setScope(e.target.value as 'mine' | 'all')}
          aria-label="Whose tasks"
        >
          <option value="mine">My tasks</option>
          <option value="all">Everyone’s</option>
        </select>
        <select
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm"
          value={status}
          onChange={(e) => setStatus(e.target.value as 'open' | 'done')}
          aria-label="Task status"
        >
          <option value="open">To do</option>
          <option value="done">Done</option>
        </select>
      </div>
      {canEdit && (
        <div className="mb-4 flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <input
            className={`${input} min-w-[200px] flex-1`}
            placeholder="New task"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            aria-label="Task title"
          />
          <input
            type="datetime-local"
            className={`${input} w-48`}
            value={f.due_at}
            onChange={(e) => setF({ ...f, due_at: e.target.value })}
            aria-label="Due"
          />
          <select
            className={`${input} w-40`}
            value={f.assigned_to}
            onChange={(e) => setF({ ...f, assigned_to: e.target.value })}
            aria-label="Assign to"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={btnPrimary}
            disabled={!f.title.trim()}
            onClick={async () => {
              await api(authFetch, '/api/crm/tasks', 'POST', {
                ...f,
                due_at: f.due_at ? new Date(f.due_at).toISOString() : null,
              });
              setF({ ...f, title: '', due_at: '' });
              void load();
            }}
          >
            Add
          </button>
        </div>
      )}
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {tasks.map((t) => {
          const due = dueLabel(t.due_at);
          return (
            <li key={t.id} className="flex items-center gap-3 px-4 py-3">
              <button
                type="button"
                disabled={!canEdit}
                aria-label={t.done_at ? 'Mark not done' : 'Mark done'}
                onClick={async () => {
                  await api(authFetch, `/api/crm/tasks/${t.id}`, 'PATCH', {
                    done: !t.done_at,
                  });
                  void load();
                }}
              >
                {t.done_at ? (
                  <CheckCircle2 size={18} className="text-emerald-600" />
                ) : (
                  <Circle size={18} className="text-slate-400" />
                )}
              </button>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-sm ${t.done_at ? 'text-slate-400 line-through' : 'text-slate-900'}`}
                >
                  {t.title}
                </p>
                <p className="text-xs text-slate-500">
                  {t.opportunity_name ? (
                    <button
                      type="button"
                      className="underline"
                      onClick={() => onOpenDeal(t.opportunity_id!)}
                    >
                      {t.opportunity_name}
                    </button>
                  ) : (
                    t.contact_name
                  )}
                  {scope === 'all' &&
                    t.assignee_name &&
                    ` · ${t.assignee_name}`}
                </p>
              </div>
              {due && !t.done_at && (
                <span className={`text-xs ${due.tone}`}>{due.text}</span>
              )}
              {canEdit && (
                <button
                  type="button"
                  className="oc-icon-btn p-1"
                  aria-label="Delete task"
                  onClick={async () => {
                    await api(authFetch, `/api/crm/tasks/${t.id}`, 'DELETE');
                    void load();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          );
        })}
        {!tasks.length && (
          <li className="px-4 py-8 text-center text-sm text-slate-400">
            Nothing here. Nice!
          </li>
        )}
      </ul>
    </div>
  );
}

// ─── Contacts tab ───────────────────────────────────────────────────────────────
function ContactsTab({
  authFetch,
  canEdit,
  onOpenDeal,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
  onOpenDeal: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [tags, setTags] = useState<{ tag: string; contacts: number }[]>([]);
  const [list, setList] = useState<Contact[]>([]);
  const [open, setOpen] = useState<{
    contact: Contact;
    opportunities: (Opportunity & {
      stage_name: string;
      pipeline_name: string;
    })[];
    calls: {
      id: string;
      created_at: string;
      direction: string;
      duration_sec: number | null;
      outcome: string | null;
      summary: string;
    }[];
  } | null>(null);
  const loadTags = useCallback(
    () =>
      void api<typeof tags>(authFetch, '/api/crm/tags')
        .then(setTags)
        .catch(() => {}),
    [authFetch],
  );
  useEffect(() => {
    loadTags();
  }, [loadTags]);
  useEffect(() => {
    const t = setTimeout(
      () =>
        void api<Contact[]>(
          authFetch,
          `/api/crm/contacts?${new URLSearchParams({ q, tag, limit: '100' })}`,
        )
          .then(setList)
          .catch(() => {}),
      200,
    );
    return () => clearTimeout(t);
  }, [authFetch, q, tag]);
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          <input
            className={`${input} max-w-xs`}
            placeholder="Search contacts"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search contacts"
          />
          <select
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            aria-label="Filter by tag"
          >
            <option value="">All tags</option>
            {tags.map((t) => (
              <option key={t.tag} value={t.tag}>
                {t.tag} ({t.contacts})
              </option>
            ))}
          </select>
        </div>
        <ul className="divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white">
          {list.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={`w-full px-4 py-2.5 text-left hover:bg-slate-50 ${open?.contact.id === c.id ? 'bg-amber-50' : ''}`}
                onClick={async () =>
                  setOpen(await api(authFetch, `/api/crm/contacts/${c.id}`))
                }
              >
                <p className="text-sm font-medium text-slate-900">{c.name}</p>
                <p className="text-xs text-slate-500">
                  {[c.email, c.phone].filter(Boolean).join(' · ')}
                  {c.tags.length > 0 && ` · ${c.tags.join(', ')}`}
                </p>
              </button>
            </li>
          ))}
          {!list.length && (
            <li className="px-4 py-8 text-center text-sm text-slate-400">
              No contacts found.
            </li>
          )}
        </ul>
      </div>
      {open && (
        <aside className="w-96 shrink-0 overflow-y-auto border-l border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-start">
            <div className="mr-auto">
              <p className="font-semibold text-slate-900">
                {open.contact.name}
              </p>
              <p className="text-xs text-slate-500">
                {[open.contact.email, open.contact.phone]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(null)}
            >
              <X size={16} />
            </button>
          </div>
          <p className="mb-1 text-xs font-semibold uppercase text-slate-500">
            Tags
          </p>
          <TagEditor
            authFetch={authFetch}
            contact={open.contact}
            canEdit={canEdit}
            onSaved={(c) => {
              setOpen({ ...open, contact: c });
              setList((l) => l.map((x) => (x.id === c.id ? c : x)));
              loadTags();
            }}
          />
          <p className="mb-1 mt-4 text-xs font-semibold uppercase text-slate-500">
            Deals
          </p>
          <ul className="space-y-1">
            {open.opportunities.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  className="text-sm text-slate-800 underline"
                  onClick={() => onOpenDeal(o.id)}
                >
                  {o.name}
                </button>{' '}
                <span className="text-xs text-slate-500">
                  {money(o.value_minor, o.currency)} ·{' '}
                  {o.status === 'open' ? o.stage_name : o.status}
                </span>
              </li>
            ))}
            {!open.opportunities.length && (
              <li className="text-sm text-slate-400">No deals yet.</li>
            )}
          </ul>
          {open.calls.length > 0 && (
            <>
              <p className="mb-1 mt-4 text-xs font-semibold uppercase text-slate-500">
                AI calls
              </p>
              <ul className="space-y-2">
                {open.calls.map((c) => (
                  <li key={c.id}>
                    <p className="text-xs text-slate-500">
                      {new Date(c.created_at).toLocaleString()} · {c.direction}
                      {c.duration_sec != null &&
                        ` · ${Math.max(1, Math.round(c.duration_sec / 60))} min`}
                      {c.outcome && ` · ${c.outcome.replace(/_/g, ' ')}`}
                    </p>
                    {c.summary && (
                      <p className="text-sm text-slate-800">{c.summary}</p>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      )}
    </div>
  );
}

// ─── Pipeline settings ──────────────────────────────────────────────────────────
function PipelineSettings({
  authFetch,
  pipelines,
  onChanged,
}: {
  authFetch: AuthFetch;
  pipelines: Pipeline[];
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<Pipeline | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const blank: Pipeline = {
    id: '',
    name: '',
    currency: pipelines[0]?.currency || 'USD',
    stages: [
      {
        id: '',
        name: 'New lead',
        probability: 10,
        color: 'slate',
        position: 0,
      },
    ],
  };
  const save = async () => {
    if (!editing) return;
    setError('');
    try {
      if (editing.id)
        await api(
          authFetch,
          `/api/crm/pipelines/${editing.id}`,
          'PATCH',
          editing,
        );
      else await api(authFetch, '/api/crm/pipelines', 'POST', editing);
      await onChanged();
      setSaved('Saved');
      setTimeout(() => setSaved(''), 2000);
      if (!editing.id) setEditing(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const setStage = (i: number, change: Partial<Stage>) =>
    editing &&
    setEditing({
      ...editing,
      stages: editing.stages.map((s, j) => (j === i ? { ...s, ...change } : s)),
    });
  const moveStage = (i: number, dir: -1 | 1) => {
    if (!editing) return;
    const st = [...editing.stages];
    const j = i + dir;
    if (j < 0 || j >= st.length) return;
    [st[i], st[j]] = [st[j], st[i]];
    setEditing({ ...editing, stages: st });
  };
  return (
    <div className="mx-auto flex max-w-4xl gap-6 p-6">
      <div className="w-56 shrink-0 space-y-1">
        {pipelines.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${editing?.id === p.id ? 'bg-slate-900 text-white' : 'hover:bg-slate-100'}`}
            onClick={() => setEditing(JSON.parse(JSON.stringify(p)))}
          >
            {p.name}
          </button>
        ))}
        <button
          type="button"
          className={`${btnGhost} w-full justify-center`}
          onClick={() => setEditing(blank)}
        >
          <Plus size={14} /> New pipeline
        </button>
      </div>
      <div className="min-w-0 flex-1">
        {!editing && (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <Settings2 size={15} /> Choose a pipeline to edit its stages.
          </p>
        )}
        {editing && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
              <Field id="pl-name" title="Name">
                <input
                  id="pl-name"
                  className={input}
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                />
              </Field>
              <Field id="pl-cur" title="Currency">
                <select
                  id="pl-cur"
                  className={input}
                  value={editing.currency}
                  onChange={(e) =>
                    setEditing({ ...editing, currency: e.target.value })
                  }
                >
                  {[
                    'USD',
                    'PKR',
                    'EUR',
                    'GBP',
                    'AED',
                    'SAR',
                    'INR',
                    'CAD',
                    'AUD',
                    'BDT',
                    'QAR',
                    'KWD',
                    'OMR',
                    'TRY',
                    'MYR',
                    'SGD',
                  ].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="text-sm font-semibold text-slate-900">Stages</p>
            {editing.stages.map((s, i) => (
              <div key={s.id || `new-${i}`} className="flex items-center gap-2">
                <div className="flex flex-col">
                  <button
                    type="button"
                    className="text-xs text-slate-400 hover:text-slate-700"
                    aria-label="Move up"
                    onClick={() => moveStage(i, -1)}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="text-xs text-slate-400 hover:text-slate-700"
                    aria-label="Move down"
                    onClick={() => moveStage(i, 1)}
                  >
                    ▼
                  </button>
                </div>
                <select
                  className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm"
                  value={s.color}
                  onChange={(e) => setStage(i, { color: e.target.value })}
                  aria-label="Colour"
                >
                  {Object.keys(COLOR).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <input
                  className={input}
                  value={s.name}
                  onChange={(e) => setStage(i, { name: e.target.value })}
                  aria-label="Stage name"
                />
                <input
                  className={`${input} w-20`}
                  type="number"
                  min={0}
                  max={100}
                  value={s.probability}
                  onChange={(e) =>
                    setStage(i, { probability: Number(e.target.value) })
                  }
                  aria-label="Win probability %"
                />
                <span className="text-xs text-slate-500">%</span>
                <button
                  type="button"
                  className="oc-icon-btn p-1"
                  aria-label="Remove stage"
                  disabled={editing.stages.length === 1}
                  onClick={() =>
                    setEditing({
                      ...editing,
                      stages: editing.stages.filter((_, j) => j !== i),
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={btnGhost}
              onClick={() =>
                setEditing({
                  ...editing,
                  stages: [
                    ...editing.stages,
                    {
                      id: '',
                      name: '',
                      probability: 50,
                      color: 'sky',
                      position: editing.stages.length,
                    },
                  ],
                })
              }
            >
              <Plus size={14} /> Add stage
            </button>
            <p className="text-xs text-slate-500">
              Removing a stage moves its open deals to the first stage. Won and
              lost are statuses, not stages.
            </p>
            {error && <Notice kind="error">{error}</Notice>}
            {saved && <Notice kind="ok">{saved}</Notice>}
            <div className="flex gap-2">
              <button type="button" className={btnPrimary} onClick={save}>
                {editing.id ? 'Save' : 'Create pipeline'}
              </button>
              {editing.id && pipelines.length > 1 && (
                <button
                  type="button"
                  className={btnGhost}
                  onClick={async () => {
                    if (!window.confirm(`Delete “${editing.name}”?`)) return;
                    try {
                      await api(
                        authFetch,
                        `/api/crm/pipelines/${editing.id}`,
                        'DELETE',
                      );
                      setEditing(null);
                      await onChanged();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
