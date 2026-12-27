import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ChevronLeft,
  Clock,
  Filter,
  Pause,
  Play,
  Plus,
  Trash2,
  Workflow as WorkflowIcon,
  X,
  Zap,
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
interface FieldDef {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  options?: [string, string][];
}
interface Def {
  label: string;
  group: string;
  fields: FieldDef[];
}
interface Catalog {
  triggers: Record<string, Def>;
  steps: Record<string, Def>;
  merge_tags: [string, string][];
  templates: { key: string; name: string; description: string }[];
}
export interface Step {
  id?: string;
  type: string;
  config: Record<string, unknown>;
}
interface Workflow {
  id: string;
  name: string;
  status: 'draft' | 'active' | 'paused';
  trigger: { type: string; filters: Record<string, unknown> };
  steps: Step[];
  allow_reentry: boolean;
  problems?: string[];
}
interface Row {
  id: string;
  name: string;
  status: Workflow['status'];
  trigger: Workflow['trigger'];
  step_count: number;
  runs: number;
  active_runs: number;
  updated_at: string;
}
interface Run {
  id: string;
  status: string;
  step_index: number;
  step_count: number;
  next_run_at: string | null;
  error: string | null;
  created_at: string;
  contact_name: string | null;
  logs: {
    step_index: number;
    step_type: string;
    result: string;
    detail: string;
    at: string;
  }[];
}
interface Lookups {
  pipelines: {
    id: string;
    name: string;
    stages: { id: string; name: string }[];
  }[];
  agents: { id: string; name: string }[];
  calendars: { id: string; name: string }[];
  tags: string[];
}

const STATUS_STYLE: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700',
  paused: 'bg-amber-50 text-amber-700',
  draft: 'bg-slate-100 text-slate-600',
  completed: 'bg-emerald-50 text-emerald-700',
  waiting: 'bg-sky-50 text-sky-700',
  running: 'bg-sky-50 text-sky-700',
  stopped: 'bg-slate-100 text-slate-600',
  failed: 'bg-red-50 text-red-700',
  cancelled: 'bg-slate-100 text-slate-500',
};
const RESULT_STYLE: Record<string, string> = {
  ok: 'text-emerald-700',
  skipped: 'text-amber-700',
  failed: 'text-red-700',
  stopped: 'text-slate-500',
};

// ─── Helpers (exported for tests) ───────────────────────────────────────────────
/** One line describing a step, e.g. "Wait 2 days" or "Add tag “vip”". */
export function stepSummary(
  step: Step,
  catalog: Pick<Catalog, 'steps'>,
  lookups?: Partial<Lookups>,
) {
  const c = step.config as Record<string, string | number | undefined>;
  const label = catalog.steps[step.type]?.label || step.type;
  const stage = (id?: unknown) =>
    lookups?.pipelines?.flatMap((p) => p.stages).find((s) => s.id === id)?.name;
  switch (step.type) {
    case 'wait':
      return c.amount
        ? `Wait ${c.amount} ${c.amount === 1 ? String(c.unit || 'minutes').replace(/s$/, '') : c.unit || 'minutes'}`
        : label;
    case 'add_tag':
    case 'remove_tag':
      return c.tag ? `${label} “${c.tag}”` : label;
    case 'send_email':
    case 'notify_staff':
      return c.subject ? `${label}: ${c.subject}` : label;
    case 'send_sms':
      return c.text
        ? `${label}: ${String(c.text).slice(0, 40)}${String(c.text).length > 40 ? '…' : ''}`
        : label;
    case 'move_opportunity':
      return stage(c.stage_id) ? `Move deal to ${stage(c.stage_id)}` : label;
    case 'create_task':
      return c.title ? `Create task: ${c.title}` : label;
    case 'condition': {
      const opt = catalog.steps.condition?.fields
        .find((f) => f.key === 'check')
        ?.options?.find(([k]) => k === c.check)?.[1];
      return opt ? `Only if: ${opt}${c.value ? ` ${c.value}` : ''}` : label;
    }
    default:
      return label;
  }
}

/** Inserts a step at an index (immutably). */
export function insertStep(steps: Step[], index: number, step: Step) {
  return [...steps.slice(0, index), step, ...steps.slice(index)];
}

/** Required fields still empty, as labels. */
export function missingFields(
  def: Def | undefined,
  config: Record<string, unknown>,
) {
  return (def?.fields || [])
    .filter(
      (f) => f.required && (config[f.key] == null || config[f.key] === ''),
    )
    .map((f) => f.label);
}

// ─── Field editor ───────────────────────────────────────────────────────────────
function FieldInput({
  f,
  value,
  onChange,
  lookups,
  config,
}: {
  f: FieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
  lookups: Lookups;
  config: Record<string, unknown>;
}) {
  const id = `wf-${f.key}`;
  const v = value == null ? '' : String(value);
  let control;
  if (f.type === 'textarea')
    control = (
      <textarea
        id={id}
        rows={5}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  else if (f.type === 'number')
    control = (
      <input
        id={id}
        type="number"
        min={0}
        className={input}
        value={v}
        onChange={(e) =>
          onChange(e.target.value === '' ? undefined : Number(e.target.value))
        }
      />
    );
  else if (f.type === 'select')
    control = (
      <select
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">Choose…</option>
        {f.options?.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
    );
  else if (f.type === 'pipeline')
    control = (
      <select
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">{f.required ? 'Choose…' : 'Any / first'}</option>
        {lookups.pipelines.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    );
  else if (f.type === 'stage') {
    const stages =
      (
        lookups.pipelines.find((p) => p.id === config.pipeline_id) ||
        (config.pipeline_id ? undefined : lookups.pipelines[0])
      )?.stages || [];
    control = (
      <select
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">{f.required ? 'Choose…' : 'Any / first'}</option>
        {stages.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    );
  } else if (f.type === 'agent')
    control = (
      <select
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">{f.required ? 'Choose…' : 'Deal owner'}</option>
        <option value="owner">Deal owner</option>
        {lookups.agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    );
  else if (f.type === 'calendar')
    control = (
      <select
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">Any calendar</option>
        {lookups.calendars.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    );
  else if (f.type === 'channel')
    control = (
      <select
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">Any channel</option>
        <option value="sms">SMS</option>
        <option value="whatsapp">WhatsApp</option>
        <option value="messenger">Messenger</option>
        <option value="instagram">Instagram</option>
      </select>
    );
  else if (f.type === 'tag')
    control = (
      <>
        <input
          id={id}
          list={`${id}-list`}
          className={input}
          value={v}
          onChange={(e) => onChange(e.target.value.toLowerCase())}
        />
        <datalist id={`${id}-list`}>
          {lookups.tags.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </>
    );
  else
    control = (
      <input
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  return (
    <Field id={id} title={`${f.label}${f.required ? '' : ''}`}>
      {control}
    </Field>
  );
}

function ConfigEditor({
  def,
  config,
  onChange,
  lookups,
  mergeTags,
}: {
  def: Def;
  config: Record<string, unknown>;
  onChange: (c: Record<string, unknown>) => void;
  lookups: Lookups;
  mergeTags?: [string, string][];
}) {
  const usesText = def.fields.some(
    (f) =>
      f.type === 'textarea' ||
      f.key === 'subject' ||
      f.key === 'title' ||
      f.key === 'name',
  );
  return (
    <div className="space-y-3">
      {def.fields.map((f) => (
        <FieldInput
          key={f.key}
          f={f}
          value={config[f.key]}
          config={config}
          lookups={lookups}
          onChange={(v) =>
            onChange({
              ...config,
              [f.key]: v,
              ...(f.type === 'pipeline' ? { stage_id: undefined } : {}),
            })
          }
        />
      ))}
      {!def.fields.length && (
        <p className="text-sm text-slate-500">Nothing to set up.</p>
      )}
      {usesText && mergeTags && (
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer">
            Personalise with merge tags
          </summary>
          <ul className="mt-1 grid grid-cols-1 gap-0.5">
            {mergeTags.map(([t, l]) => (
              <li key={t}>
                <code className="rounded bg-slate-100 px-1">{t}</code> {l}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// ─── Section ────────────────────────────────────────────────────────────────────
export function WorkflowsSection({
  authFetch,
  canEdit,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(
    async () => setRows(await api<Row[]>(authFetch, '/api/workflows')),
    [authFetch],
  );
  useEffect(() => {
    void api<Catalog>(authFetch, '/api/workflows/catalog')
      .then(setCatalog)
      .catch((e) => setError((e as Error).message));
    void load().catch((e) => setError((e as Error).message));
  }, [authFetch, load]);

  if (openId && catalog)
    return (
      <Builder
        authFetch={authFetch}
        id={openId}
        catalog={catalog}
        canEdit={canEdit}
        onBack={() => {
          setOpenId(null);
          void load();
        }}
      />
    );
  return (
    <div className="mx-auto w-full max-w-5xl flex-1 overflow-y-auto p-6">
      <div className="mb-5 flex items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold text-slate-900">Workflows</h1>
          <p className="text-sm text-slate-500">
            Automate follow-ups: when something happens, run steps like emails,
            texts, tags, deals and tasks.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setCreating(true)}
          >
            <Plus size={15} /> New workflow
          </button>
        )}
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {rows && !rows.length && (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center">
          <WorkflowIcon size={28} className="mx-auto mb-2 text-slate-300" />
          <p className="text-sm text-slate-500">
            No workflows yet. Start from a template, or build your own.
          </p>
        </div>
      )}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
                onClick={() => setOpenId(r.id)}
              >
                <Zap
                  size={16}
                  className={
                    r.status === 'active' ? 'text-amber-500' : 'text-slate-300'
                  }
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-900">
                    {r.name}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    When:{' '}
                    {catalog?.triggers[r.trigger?.type]?.label ||
                      'no trigger yet'}{' '}
                    · {r.step_count} {r.step_count === 1 ? 'step' : 'steps'}
                  </p>
                </div>
                <span className="text-xs text-slate-500">
                  {r.runs} runs
                  {r.active_runs ? ` · ${r.active_runs} in progress` : ''}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[r.status]}`}
                >
                  {r.status === 'active' ? 'On' : r.status}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && catalog && (
        <Modal title="New workflow" onClose={() => setCreating(false)}>
          <div className="space-y-2">
            <button
              type="button"
              className="w-full rounded-lg border border-slate-200 p-3 text-left hover:border-slate-400"
              onClick={async () => {
                const w = await api<Workflow>(
                  authFetch,
                  '/api/workflows',
                  'POST',
                  { name: 'Untitled workflow' },
                );
                setCreating(false);
                setOpenId(w.id);
              }}
            >
              <p className="font-medium text-slate-900">Start from scratch</p>
              <p className="text-xs text-slate-500">
                Pick a trigger and add your own steps.
              </p>
            </button>
            {catalog.templates.map((t) => (
              <button
                key={t.key}
                type="button"
                className="w-full rounded-lg border border-slate-200 p-3 text-left hover:border-slate-400"
                onClick={async () => {
                  const w = await api<Workflow>(
                    authFetch,
                    '/api/workflows',
                    'POST',
                    { template: t.key },
                  );
                  setCreating(false);
                  setOpenId(w.id);
                }}
              >
                <p className="font-medium text-slate-900">{t.name}</p>
                <p className="text-xs text-slate-500">{t.description}</p>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Builder ────────────────────────────────────────────────────────────────────
function Builder({
  authFetch,
  id,
  catalog,
  canEdit,
  onBack,
}: {
  authFetch: AuthFetch;
  id: string;
  catalog: Catalog;
  canEdit: boolean;
  onBack: () => void;
}) {
  const [w, setW] = useState<Workflow | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<'trigger' | number | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [tab, setTab] = useState<'build' | 'runs'>('build');
  const [lookups, setLookups] = useState<Lookups>({
    pipelines: [],
    agents: [],
    calendars: [],
    tags: [],
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void api<Workflow>(authFetch, `/api/workflows/${id}`)
      .then((x) => {
        setW(x);
        if (!x.trigger?.type) setSel('trigger');
      })
      .catch((e) => setError((e as Error).message));
    void api<Lookups['pipelines']>(authFetch, '/api/crm/pipelines')
      .then((pipelines) => setLookups((l) => ({ ...l, pipelines })))
      .catch(() => {});
    void api<Lookups['agents']>(authFetch, '/api/chat/people')
      .then((agents) => setLookups((l) => ({ ...l, agents })))
      .catch(() => {});
    void api<Lookups['calendars']>(authFetch, '/api/calendars')
      .then((calendars) => setLookups((l) => ({ ...l, calendars })))
      .catch(() => {});
    void api<{ tag: string }[]>(authFetch, '/api/crm/tags')
      .then((t) => setLookups((l) => ({ ...l, tags: t.map((x) => x.tag) })))
      .catch(() => {});
  }, [authFetch, id]);

  const change = (next: Partial<Workflow>) => {
    setW((cur) => (cur ? { ...cur, ...next } : cur));
    setDirty(true);
    setNotice('');
  };
  const save = async () => {
    if (!w) return null;
    setError('');
    try {
      const out = await api<Workflow>(
        authFetch,
        `/api/workflows/${id}`,
        'PATCH',
        {
          name: w.name,
          trigger: w.trigger,
          steps: w.steps,
          allow_reentry: w.allow_reentry,
        },
      );
      setW(out);
      setDirty(false);
      setNotice('Saved');
      return out;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  };
  const setStatus = async (status: 'active' | 'paused') => {
    if (dirty && !(await save())) return;
    setError('');
    try {
      const out = await api<Workflow>(
        authFetch,
        `/api/workflows/${id}/status`,
        'POST',
        { status },
      );
      setW((cur) => (cur ? { ...cur, status: out.status } : cur));
      setNotice(
        status === 'active'
          ? 'Workflow is on. It runs for new events from now.'
          : 'Paused. People already in it stop at their next step.',
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const problems = useMemo(() => {
    if (!w) return [];
    const p: string[] = [];
    if (!catalog.triggers[w.trigger?.type]) p.push('Choose a trigger');
    if (!w.steps.length) p.push('Add at least one step');
    w.steps.forEach((s, i) => {
      const m = missingFields(catalog.steps[s.type], s.config);
      if (m.length) p.push(`Step ${i + 1}: ${m.join(', ')}`);
    });
    return p;
  }, [w, catalog]);

  if (!w)
    return (
      <div className="p-6">
        {error ? (
          <Notice kind="error">{error}</Notice>
        ) : (
          <p className="text-sm text-slate-500">Loading…</p>
        )}
      </div>
    );
  const tdef = catalog.triggers[w.trigger?.type];
  const groups = (defs: Record<string, Def>) =>
    Object.entries(defs).reduce<Record<string, [string, Def][]>>(
      (acc, [k, d]) => {
        (acc[d.group] ||= []).push([k, d]);
        return acc;
      },
      {},
    );
  const AddButton = ({ index }: { index: number }) => (
    <div className="flex flex-col items-center">
      <ArrowDown size={14} className="text-slate-300" />
      {canEdit && (
        <button
          type="button"
          className="my-1 flex h-7 w-7 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-500 hover:border-amber-400 hover:text-amber-600"
          aria-label="Add step here"
          onClick={() => setAdding(index)}
        >
          <Plus size={14} />
        </button>
      )}
    </div>
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-5 py-3">
        <button
          type="button"
          className="oc-icon-btn p-1.5"
          aria-label="Back to workflows"
          onClick={onBack}
        >
          <ChevronLeft size={18} />
        </button>
        <input
          className="min-w-[200px] flex-1 rounded-md border border-transparent px-2 py-1 text-lg font-semibold text-slate-900 hover:border-slate-200 focus:border-slate-300"
          value={w.name}
          disabled={!canEdit}
          onChange={(e) => change({ name: e.target.value })}
          aria-label="Workflow name"
        />
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_STYLE[w.status]}`}
        >
          {w.status === 'active' ? 'On' : w.status}
        </span>
        <div className="flex rounded-lg border border-slate-200 p-0.5 text-sm">
          {(['build', 'runs'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 ${tab === t ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              {t === 'build' ? 'Build' : 'Runs'}
            </button>
          ))}
        </div>
        {canEdit && (
          <>
            {dirty && (
              <button
                type="button"
                className={btnGhost}
                onClick={() => void save()}
              >
                Save
              </button>
            )}
            <button
              type="button"
              className={btnGhost}
              disabled={!!problems.length}
              onClick={() => setTesting(true)}
            >
              Test run
            </button>
            {w.status === 'active' ? (
              <button
                type="button"
                className={btnGhost}
                onClick={() => void setStatus('paused')}
              >
                <Pause size={15} /> Pause
              </button>
            ) : (
              <button
                type="button"
                className={btnPrimary}
                disabled={!!problems.length}
                title={problems.join('\n')}
                onClick={() => void setStatus('active')}
              >
                <Play size={15} /> Turn on
              </button>
            )}
          </>
        )}
      </div>
      {(error || notice || (problems.length > 0 && w.status !== 'active')) && (
        <div className="space-y-2 px-5 pt-3">
          {error && <Notice kind="error">{error}</Notice>}
          {notice && !error && <Notice kind="ok">{notice}</Notice>}
          {problems.length > 0 && w.status !== 'active' && !error && (
            <Notice kind="info">To turn it on: {problems.join(' · ')}</Notice>
          )}
        </div>
      )}

      {tab === 'runs' ? (
        <Runs
          authFetch={authFetch}
          id={id}
          catalog={catalog}
          lookups={lookups}
          canEdit={canEdit}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-y-auto bg-slate-50 p-6">
            <div className="mx-auto flex max-w-md flex-col items-stretch">
              <button
                type="button"
                onClick={() => setSel('trigger')}
                className={`rounded-xl border-2 bg-white p-4 text-left shadow-sm ${sel === 'trigger' ? 'border-amber-400' : 'border-slate-200'}`}
              >
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-600">
                  <Zap size={13} /> When
                </p>
                <p className="mt-1 font-medium text-slate-900">
                  {tdef?.label || 'Choose what starts this workflow'}
                </p>
              </button>
              <AddButton index={0} />
              {w.steps.map((s, i) => {
                const def = catalog.steps[s.type];
                const missing = missingFields(def, s.config);
                const icon =
                  s.type === 'wait' ? (
                    <Clock size={13} />
                  ) : s.type === 'condition' ? (
                    <Filter size={13} />
                  ) : null;
                return (
                  <div key={s.id || i} className="flex flex-col items-stretch">
                    <div
                      className={`group relative rounded-xl border-2 bg-white p-4 shadow-sm ${sel === i ? 'border-amber-400' : missing.length ? 'border-red-200' : 'border-slate-200'}`}
                    >
                      <button
                        type="button"
                        className="w-full text-left"
                        onClick={() => setSel(i)}
                      >
                        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {icon}
                          {i + 1}. {def?.group}
                        </p>
                        <p className="mt-1 font-medium text-slate-900">
                          {stepSummary(s, catalog, lookups)}
                        </p>
                        {missing.length > 0 && (
                          <p className="mt-1 text-xs text-red-600">
                            Fill in: {missing.join(', ')}
                          </p>
                        )}
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          className="absolute right-2 top-2 hidden rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 group-hover:block"
                          aria-label={`Remove step ${i + 1}`}
                          onClick={() => {
                            change({
                              steps: w.steps.filter((_, j) => j !== i),
                            });
                            setSel(null);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                    <AddButton index={i + 1} />
                  </div>
                );
              })}
              <div className="rounded-full bg-slate-200 px-3 py-1 text-center text-xs text-slate-600">
                End
              </div>
            </div>
          </div>
          <aside className="w-96 shrink-0 overflow-y-auto border-l border-slate-200 bg-white p-5">
            {sel === null && (
              <div className="space-y-4 text-sm text-slate-600">
                <p>
                  Select the trigger or a step to set it up. Use the + buttons
                  to add steps.
                </p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={w.allow_reentry}
                    disabled={!canEdit}
                    onChange={(e) =>
                      change({ allow_reentry: e.target.checked })
                    }
                  />
                  <span>
                    Let the same contact go through this workflow more than once
                    <span className="block text-xs text-slate-400">
                      Off: each contact enters once. Either way, never twice
                      within 30 seconds.
                    </span>
                  </span>
                </label>
              </div>
            )}
            {sel === 'trigger' && (
              <div className="space-y-3">
                <p className="font-semibold text-slate-900">Trigger</p>
                <Field id="wf-trigger" title="Start this workflow when…">
                  <select
                    id="wf-trigger"
                    className={input}
                    value={w.trigger?.type || ''}
                    disabled={!canEdit}
                    onChange={(e) =>
                      change({ trigger: { type: e.target.value, filters: {} } })
                    }
                  >
                    <option value="">Choose…</option>
                    {Object.entries(groups(catalog.triggers)).map(
                      ([g, items]) => (
                        <optgroup key={g} label={g}>
                          {items.map(([k, d]) => (
                            <option key={k} value={k}>
                              {d.label}
                            </option>
                          ))}
                        </optgroup>
                      ),
                    )}
                  </select>
                </Field>
                {tdef && (
                  <fieldset disabled={!canEdit}>
                    <ConfigEditor
                      def={tdef}
                      config={w.trigger.filters || {}}
                      lookups={lookups}
                      onChange={(filters) =>
                        change({ trigger: { ...w.trigger, filters } })
                      }
                    />
                  </fieldset>
                )}
              </div>
            )}
            {typeof sel === 'number' && w.steps[sel] && (
              <div className="space-y-3">
                <div className="flex items-center">
                  <p className="mr-auto font-semibold text-slate-900">
                    Step {sel + 1}: {catalog.steps[w.steps[sel].type]?.label}
                  </p>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setSel(null)}
                  >
                    <X size={16} />
                  </button>
                </div>
                <fieldset disabled={!canEdit}>
                  <ConfigEditor
                    def={catalog.steps[w.steps[sel].type]}
                    config={w.steps[sel].config}
                    lookups={lookups}
                    mergeTags={catalog.merge_tags}
                    onChange={(config) =>
                      change({
                        steps: w.steps.map((s, j) =>
                          j === sel ? { ...s, config } : s,
                        ),
                      })
                    }
                  />
                </fieldset>
              </div>
            )}
          </aside>
        </div>
      )}

      {adding !== null && (
        <Modal title="Add a step" onClose={() => setAdding(null)}>
          <div className="space-y-4">
            {Object.entries(groups(catalog.steps)).map(([g, items]) => (
              <div key={g}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {g}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {items.map(([k, d]) => (
                    <button
                      key={k}
                      type="button"
                      className="rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:border-amber-400"
                      onClick={() => {
                        change({
                          steps: insertStep(w.steps, adding, {
                            type: k,
                            config:
                              k === 'wait' ? { amount: 1, unit: 'days' } : {},
                          }),
                        });
                        setSel(adding);
                        setAdding(null);
                      }}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {testing && (
        <TestRun
          authFetch={authFetch}
          id={id}
          dirty={dirty}
          save={save}
          onClose={() => setTesting(false)}
          onDone={() => {
            setTesting(false);
            setTab('runs');
          }}
        />
      )}
    </div>
  );
}

function TestRun({
  authFetch,
  id,
  dirty,
  save,
  onClose,
  onDone,
}: {
  authFetch: AuthFetch;
  id: string;
  dirty: boolean;
  save: () => Promise<Workflow | null>;
  onClose: () => void;
  onDone: () => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<
    { id: string; name: string; email: string | null; phone: string | null }[]
  >([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const t = setTimeout(
      () =>
        void api<typeof hits>(
          authFetch,
          `/api/crm/contacts?${new URLSearchParams({ q, limit: '10' })}`,
        )
          .then(setHits)
          .catch(() => {}),
      200,
    );
    return () => clearTimeout(t);
  }, [authFetch, q]);
  return (
    <Modal title="Run for one contact" onClose={onClose}>
      <p className="mb-3 text-sm text-slate-500">
        The steps really run (emails and texts are sent), skipping the trigger.
        Waits are kept, so use short ones while testing.
      </p>
      <input
        className={input}
        placeholder="Search contacts"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Search contacts"
      />
      <ul className="mt-2 max-h-72 divide-y divide-slate-100 overflow-y-auto">
        {hits.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="w-full px-2 py-2 text-left text-sm hover:bg-slate-50"
              onClick={async () => {
                setError('');
                try {
                  if (dirty && !(await save())) return;
                  await api(authFetch, `/api/workflows/${id}/run`, 'POST', {
                    visitor_id: c.id,
                  });
                  onDone();
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              {c.name}{' '}
              <span className="text-xs text-slate-500">
                {c.email || c.phone}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <div className="mt-2">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
    </Modal>
  );
}

function Runs({
  authFetch,
  id,
  catalog,
  lookups,
  canEdit,
}: {
  authFetch: AuthFetch;
  id: string;
  catalog: Catalog;
  lookups: Lookups;
  canEdit: boolean;
}) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(
    async () =>
      setRuns(await api<Run[]>(authFetch, `/api/workflows/${id}/runs`)),
    [authFetch, id],
  );
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);
  void lookups;
  return (
    <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto p-6">
      {runs && !runs.length && (
        <p className="text-sm text-slate-500">
          No runs yet. Turn the workflow on, or use Test run.
        </p>
      )}
      <ul className="space-y-2">
        {runs?.map((r) => (
          <li
            key={r.id}
            className="rounded-xl border border-slate-200 bg-white"
          >
            <button
              type="button"
              className="flex w-full items-center gap-3 px-4 py-3 text-left"
              onClick={() => setOpen(open === r.id ? null : r.id)}
            >
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[r.status]}`}
              >
                {r.status}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-slate-900">
                {r.contact_name || 'No contact'}
              </span>
              <span className="text-xs text-slate-500">
                Step{' '}
                {Math.min(
                  r.step_index + (r.status === 'completed' ? 0 : 1),
                  r.step_count,
                )}{' '}
                of {r.step_count}
                {r.status === 'waiting' && r.next_run_at
                  ? ` · continues ${new Date(r.next_run_at).toLocaleString()}`
                  : ''}
              </span>
              <span className="text-xs text-slate-400">
                {new Date(r.created_at).toLocaleString()}
              </span>
            </button>
            {open === r.id && (
              <div className="border-t border-slate-100 px-4 py-3">
                <ol className="space-y-1 text-sm">
                  {r.logs.map((l, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="w-5 text-right text-slate-400">
                        {l.step_index + 1}.
                      </span>
                      <span className="text-slate-700">
                        {catalog.steps[l.step_type]?.label || l.step_type}
                      </span>
                      <span className={RESULT_STYLE[l.result] || ''}>
                        {l.result}
                      </span>
                      <span className="text-slate-500">{l.detail}</span>
                    </li>
                  ))}
                </ol>
                {r.error && (
                  <p className="mt-2 text-sm text-red-600">{r.error}</p>
                )}
                {canEdit &&
                  (r.status === 'waiting' || r.status === 'running') && (
                    <button
                      type="button"
                      className={`${btnGhost} mt-2`}
                      onClick={async () => {
                        await api(
                          authFetch,
                          `/api/workflows/runs/${r.id}/cancel`,
                          'POST',
                        );
                        void load();
                      }}
                    >
                      Stop this run
                    </button>
                  )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
