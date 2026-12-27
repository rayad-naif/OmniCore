import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  Copy,
  ExternalLink,
  Globe,
  Plus,
  RefreshCw,
  Trash2,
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
interface FieldDef {
  key: string;
  label: string;
  type: string;
  options?: [string, string][];
  fields?: FieldDef[];
}
interface Catalog {
  blocks: Record<string, { label: string; fields: FieldDef[] }>;
  form_fields: string[];
  templates: {
    key: string;
    label: string;
    description: string;
    kind: string;
    pages: number;
  }[];
}
export interface Block {
  id: string;
  type: string;
  data: Record<string, unknown>;
}
interface Page {
  id: string;
  title: string;
  path: string;
  position: number;
  blocks: Block[];
  has_changes: boolean;
}
interface Site {
  id: string;
  name: string;
  slug: string;
  kind: 'website' | 'funnel';
  theme: { color: string; font: string; mode: string };
  seo: { title: string; description: string };
  published: boolean;
  published_at: string | null;
  pages: Page[];
  has_unpublished: boolean;
}
interface Row {
  id: string;
  name: string;
  slug: string;
  kind: string;
  published: boolean;
  pages: number;
  views_30d: number;
  submissions: number;
  updated_at: string;
}
interface Submission {
  id: string;
  form_name: string;
  page_title: string | null;
  data: Record<string, string>;
  created_at: string;
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  company: 'Company',
  message: 'Message',
};

// ─── Helpers (exported for tests) ───────────────────────────────────────────────
export function siteUrl(
  slug: string,
  path = '',
  origin = typeof window === 'undefined' ? '' : window.location.origin,
) {
  return `${origin}/s/${slug}${path ? `/${path}` : ''}`;
}

/** Moves an item up or down (immutably). */
export function move<T>(list: T[], index: number, dir: -1 | 1) {
  const j = index + dir;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[index], out[j]] = [out[j], out[index]];
  return out;
}

/** A new, empty block of a type, with sensible defaults. */
export function newBlock(type: string): Block {
  const id = Math.random().toString(36).slice(2, 10);
  const defaults: Record<string, Record<string, unknown>> = {
    hero: { heading: 'Your headline', align: 'center' },
    text: { heading: 'Heading', body: 'Write something here.' },
    features: {
      heading: 'Features',
      items: [{ title: 'Feature', text: 'Describe it.' }],
    },
    testimonials: {
      heading: 'What people say',
      items: [{ quote: 'Great!', name: 'Customer' }],
    },
    pricing: {
      heading: 'Pricing',
      items: [
        {
          name: 'Plan',
          price: '0',
          features: '',
          button_text: 'Choose',
          button_link: '#next',
        },
      ],
    },
    faq: { heading: 'FAQ', items: [{ q: 'Question?', a: 'Answer.' }] },
    form: {
      heading: 'Get in touch',
      fields: ['name', 'email'],
      button_text: 'Submit',
      after: 'message',
      success: 'Thank you! We’ll be in touch.',
    },
    cta: {
      heading: 'Ready?',
      button_text: 'Get started',
      button_link: '#next',
    },
    footer: { text: '' },
    spacer: { size: 'md' },
  };
  return { id, type, data: defaults[type] || {} };
}

// ─── Section ────────────────────────────────────────────────────────────────────
export function SitesSection({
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
    async () => setRows(await api<Row[]>(authFetch, '/api/sites')),
    [authFetch],
  );
  useEffect(() => {
    void api<Catalog>(authFetch, '/api/sites/catalog')
      .then(setCatalog)
      .catch((e) => setError((e as Error).message));
    void load().catch((e) => setError((e as Error).message));
  }, [authFetch, load]);

  if (openId && catalog)
    return (
      <Editor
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
          <h1 className="text-xl font-semibold text-slate-900">
            Sites & funnels
          </h1>
          <p className="text-sm text-slate-500">
            Build websites and step-by-step funnels. Form entries become
            contacts and can start workflows.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setCreating(true)}
          >
            <Plus size={15} /> New site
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
          <Globe size={28} className="mx-auto mb-2 text-slate-300" />
          <p className="text-sm text-slate-500">
            No sites yet. Start from a template.
          </p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {rows?.map((r) => (
          <button
            key={r.id}
            type="button"
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-slate-400"
            onClick={() => setOpenId(r.id)}
          >
            <div className="mb-1 flex items-center gap-2">
              <p className="mr-auto truncate font-semibold text-slate-900">
                {r.name}
              </p>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.published ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}
              >
                {r.published ? 'Published' : 'Draft'}
              </span>
            </div>
            <p className="truncate text-xs text-slate-500">
              /s/{r.slug} · {r.kind === 'funnel' ? 'Funnel' : 'Website'} ·{' '}
              {r.pages} {r.pages === 1 ? 'page' : 'pages'}
            </p>
            <p className="mt-2 text-sm text-slate-600">
              {r.views_30d} views (30 days) · {r.submissions} form entries
            </p>
          </button>
        ))}
      </div>
      {creating && catalog && (
        <NewSite
          authFetch={authFetch}
          catalog={catalog}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      )}
    </div>
  );
}

function NewSite({
  authFetch,
  catalog,
  onClose,
  onCreated,
}: {
  authFetch: AuthFetch;
  catalog: Catalog;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('website');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="New site or funnel" onClose={onClose}>
      <div className="space-y-3">
        <Field id="ns-name" title="Name">
          <input
            id="ns-name"
            className={input}
            placeholder="e.g. Atelier Bridal"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="grid gap-2 sm:grid-cols-2">
          {catalog.templates.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTemplate(t.key)}
              className={`rounded-lg border p-3 text-left ${template === t.key ? 'border-amber-400 bg-amber-50' : 'border-slate-200 hover:border-slate-400'}`}
            >
              <p className="text-sm font-medium text-slate-900">{t.label}</p>
              <p className="text-xs text-slate-500">{t.description}</p>
            </button>
          ))}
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
              const s = await api<Site>(authFetch, '/api/sites', 'POST', {
                name,
                template,
              });
              onCreated(s.id);
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Create
        </button>
      </div>
    </Modal>
  );
}

// ─── Block field editor ─────────────────────────────────────────────────────────
function FieldEditor({
  f,
  value,
  onChange,
  formFields,
}: {
  f: FieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
  formFields: string[];
}) {
  const id = `blk-${f.key}`;
  const v = value == null ? '' : String(value);
  if (f.type === 'textarea')
    return (
      <Field id={id} title={f.label}>
        <textarea
          id={id}
          rows={4}
          className={input}
          value={v}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  if (f.type === 'select')
    return (
      <Field id={id} title={f.label}>
        <select
          id={id}
          className={input}
          value={v}
          onChange={(e) => onChange(e.target.value)}
        >
          {f.options?.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Field>
    );
  if (f.type === 'formfields') {
    const list = Array.isArray(value) ? (value as string[]) : [];
    return (
      <Field title={f.label}>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {formFields.map((k) => (
            <label
              key={k}
              className="flex items-center gap-1.5 text-sm text-slate-700"
            >
              <input
                type="checkbox"
                checked={list.includes(k)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...list, k]
                      : list.filter((x) => x !== k),
                  )
                }
              />
              {FIELD_LABEL[k] || k}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Email or phone is always asked for, so the entry can become a contact.
        </p>
      </Field>
    );
  }
  if (f.type === 'items') {
    const items = Array.isArray(value)
      ? (value as Record<string, unknown>[])
      : [];
    return (
      <div>
        <p className="mb-1 text-xs font-medium text-slate-600">{f.label}</p>
        <div className="space-y-2">
          {items.map((item, i) => (
            <div key={i} className="rounded-lg border border-slate-200 p-2">
              <div className="mb-1 flex items-center gap-1">
                <span className="mr-auto text-xs text-slate-400">#{i + 1}</span>
                <button
                  type="button"
                  className="oc-icon-btn p-0.5"
                  aria-label="Move up"
                  onClick={() => onChange(move(items, i, -1))}
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  className="oc-icon-btn p-0.5"
                  aria-label="Move down"
                  onClick={() => onChange(move(items, i, 1))}
                >
                  <ArrowDown size={12} />
                </button>
                <button
                  type="button"
                  className="oc-icon-btn p-0.5"
                  aria-label="Remove"
                  onClick={() => onChange(items.filter((_, j) => j !== i))}
                >
                  <X size={12} />
                </button>
              </div>
              <div className="space-y-2">
                {f.fields?.map((sf) => (
                  <FieldEditor
                    key={sf.key}
                    f={{ ...sf, key: `${f.key}-${i}-${sf.key}` }}
                    value={item[sf.key]}
                    formFields={formFields}
                    onChange={(nv) =>
                      onChange(
                        items.map((x, j) =>
                          j === i ? { ...x, [sf.key]: nv } : x,
                        ),
                      )
                    }
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className={`${btnGhost} mt-2 py-1 text-xs`}
          onClick={() => onChange([...items, {}])}
        >
          <Plus size={12} /> Add
        </button>
      </div>
    );
  }
  const hint =
    f.type === 'link'
      ? '#next = next funnel step · /about · https://… · mailto: · tel:'
      : f.type === 'image'
        ? 'An https:// image link'
        : undefined;
  return (
    <Field id={id} title={f.label} hint={hint}>
      <input
        id={id}
        className={input}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

// ─── Editor ─────────────────────────────────────────────────────────────────────
function Editor({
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
  const [site, setSite] = useState<Site | null>(null);
  const [pageId, setPageId] = useState('');
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<'edit' | 'settings' | 'entries'>('edit');
  const [token, setToken] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const page = site?.pages.find((p) => p.id === pageId);

  const loadSite = useCallback(
    async (keepPage?: string) => {
      const s = await api<Site>(authFetch, `/api/sites/${id}`);
      setSite(s);
      const pid =
        keepPage && s.pages.some((p) => p.id === keepPage)
          ? keepPage
          : s.pages[0]?.id || '';
      setPageId(pid);
      setBlocks(s.pages.find((p) => p.id === pid)?.blocks || []);
      setDirty(false);
    },
    [authFetch, id],
  );
  useEffect(() => {
    void loadSite().catch((e) => setError((e as Error).message));
    void api<{ token: string }>(authFetch, `/api/sites/${id}/preview-token`)
      .then((t) => setToken(t.token))
      .catch(() => {});
  }, [authFetch, id, loadSite]);

  const choosePage = (pid: string) => {
    if (
      dirty &&
      !window.confirm('You have unsaved changes on this page. Discard them?')
    )
      return;
    setPageId(pid);
    setBlocks(site?.pages.find((p) => p.id === pid)?.blocks || []);
    setSel(null);
    setDirty(false);
  };
  const editBlocks = (next: Block[]) => {
    setBlocks(next);
    setDirty(true);
    setNotice('');
  };
  const saveDraft = async () => {
    if (!page) return false;
    setError('');
    try {
      const s = await api<Site>(
        authFetch,
        `/api/sites/${id}/pages/${page.id}`,
        'PATCH',
        { blocks },
      );
      setSite(s);
      setBlocks(s.pages.find((p) => p.id === page.id)?.blocks || []);
      setDirty(false);
      setReload((n) => n + 1);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const publish = async (on: boolean) => {
    if (dirty && !(await saveDraft())) return;
    setError('');
    try {
      setSite(
        await api<Site>(
          authFetch,
          `/api/sites/${id}/${on ? 'publish' : 'unpublish'}`,
          'POST',
        ),
      );
      setNotice(
        on
          ? 'Published. Visitors now see these pages.'
          : 'Unpublished. The site is offline.',
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const pageAction = async (fn: () => Promise<Site>, keep?: string) => {
    setError('');
    try {
      const s = await fn();
      setSite(s);
      const pid =
        keep && s.pages.some((p) => p.id === keep)
          ? keep
          : s.pages[s.pages.length - 1]?.id || '';
      setPageId(pid);
      setBlocks(s.pages.find((p) => p.id === pid)?.blocks || []);
      setDirty(false);
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!site)
    return (
      <div className="p-6">
        {error ? (
          <Notice kind="error">{error}</Notice>
        ) : (
          <p className="text-sm text-slate-500">Loading…</p>
        )}
      </div>
    );
  const selBlock = blocks.find((b) => b.id === sel);
  const preview =
    page && token
      ? `/s/${site.slug}${page.path ? `/${page.path}` : ''}?preview=${encodeURIComponent(token)}&v=${reload}`
      : '';
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <button
          type="button"
          className="oc-icon-btn p-1.5"
          aria-label="Back to sites"
          onClick={() => {
            if (!dirty || window.confirm('Discard unsaved changes?')) onBack();
          }}
        >
          <ChevronLeft size={18} />
        </button>
        <p className="mr-2 font-semibold text-slate-900">{site.name}</p>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${site.published ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}
        >
          {site.published
            ? site.has_unpublished
              ? 'Published · changes not live'
              : 'Published'
            : 'Draft'}
        </span>
        <div className="ml-2 flex rounded-lg border border-slate-200 p-0.5 text-sm">
          {(['edit', 'settings', 'entries'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 ${tab === t ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              {t === 'edit'
                ? 'Pages'
                : t === 'settings'
                  ? 'Settings'
                  : 'Form entries'}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {site.published && (
            <a
              className={btnGhost}
              href={siteUrl(site.slug)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={14} /> Visit
            </a>
          )}
          {canEdit && dirty && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => void saveDraft()}
            >
              Save draft
            </button>
          )}
          {canEdit && site.published && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => void publish(false)}
            >
              Unpublish
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className={btnPrimary}
              disabled={site.published && !site.has_unpublished && !dirty}
              onClick={() => void publish(true)}
            >
              {site.published ? 'Update live site' : 'Publish'}
            </button>
          )}
        </div>
      </div>
      {(error || notice) && (
        <div className="px-4 pt-2">
          {error ? (
            <Notice kind="error">{error}</Notice>
          ) : (
            <Notice kind="ok">{notice}</Notice>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <SiteSettings
          authFetch={authFetch}
          site={site}
          canEdit={canEdit}
          onSaved={(s) => {
            setSite(s);
            setReload((n) => n + 1);
          }}
        />
      )}
      {tab === 'entries' && <Entries authFetch={authFetch} siteId={site.id} />}
      {tab === 'edit' && (
        <div className="flex min-h-0 flex-1">
          <aside className="w-56 shrink-0 overflow-y-auto border-r border-slate-200 bg-white p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              {site.kind === 'funnel' ? 'Funnel steps' : 'Pages'}
            </p>
            <ul className="space-y-1">
              {site.pages.map((p, i) => (
                <li
                  key={p.id}
                  className={`group rounded-lg ${p.id === pageId ? 'bg-amber-50' : 'hover:bg-slate-50'}`}
                >
                  <button
                    type="button"
                    className="w-full px-2.5 py-1.5 text-left"
                    onClick={() => choosePage(p.id)}
                  >
                    <p className="truncate text-sm font-medium text-slate-900">
                      {site.kind === 'funnel' ? `${i + 1}. ` : ''}
                      {p.title}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      /{p.path}
                      {p.has_changes ? ' · changed' : ''}
                    </p>
                  </button>
                  {canEdit && p.id === pageId && (
                    <div className="flex gap-0.5 px-2 pb-1.5">
                      <button
                        type="button"
                        className="oc-icon-btn p-0.5"
                        aria-label="Move page up"
                        onClick={() =>
                          void pageAction(
                            () =>
                              api(
                                authFetch,
                                `/api/sites/${id}/pages/order`,
                                'POST',
                                {
                                  ids: move(site.pages, i, -1).map((x) => x.id),
                                },
                              ),
                            p.id,
                          )
                        }
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="oc-icon-btn p-0.5"
                        aria-label="Move page down"
                        onClick={() =>
                          void pageAction(
                            () =>
                              api(
                                authFetch,
                                `/api/sites/${id}/pages/order`,
                                'POST',
                                {
                                  ids: move(site.pages, i, 1).map((x) => x.id),
                                },
                              ),
                            p.id,
                          )
                        }
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        className="oc-icon-btn ml-auto px-1 text-xs"
                        onClick={() => {
                          const t = window.prompt('Page title', p.title);
                          const path =
                            t !== null
                              ? window.prompt(
                                  'Address (blank for the home page)',
                                  p.path,
                                )
                              : null;
                          if (t !== null && path !== null)
                            void pageAction(
                              () =>
                                api(
                                  authFetch,
                                  `/api/sites/${id}/pages/${p.id}`,
                                  'PATCH',
                                  { title: t, path },
                                ),
                              p.id,
                            );
                        }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className="oc-icon-btn p-0.5"
                        aria-label="Delete page"
                        onClick={() => {
                          if (window.confirm(`Delete “${p.title}”?`))
                            void pageAction(() =>
                              api(
                                authFetch,
                                `/api/sites/${id}/pages/${p.id}`,
                                'DELETE',
                              ),
                            );
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {canEdit && (
              <button
                type="button"
                className={`${btnGhost} mt-2 w-full justify-center py-1 text-xs`}
                onClick={() => {
                  const t = window.prompt('New page title');
                  if (t)
                    void pageAction(() =>
                      api(authFetch, `/api/sites/${id}/pages`, 'POST', {
                        title: t,
                      }),
                    );
                }}
              >
                <Plus size={12} /> Add page
              </button>
            )}
          </aside>
          <div className="relative min-w-0 flex-1 bg-slate-100 p-3">
            {preview ? (
              <iframe
                ref={frame}
                key={preview}
                title="Page preview"
                src={preview}
                className="h-full w-full rounded-lg border border-slate-200 bg-white"
              />
            ) : (
              <p className="text-sm text-slate-500">Loading preview…</p>
            )}
            {dirty && (
              <div className="absolute left-1/2 top-5 -translate-x-1/2 rounded-full bg-slate-900 px-3 py-1 text-xs text-white shadow">
                Unsaved changes · Save draft to refresh the preview
              </div>
            )}
            <button
              type="button"
              className="absolute right-5 top-5 rounded-full bg-white p-1.5 shadow"
              aria-label="Refresh preview"
              onClick={() => setReload((n) => n + 1)}
            >
              <RefreshCw size={14} />
            </button>
          </div>
          <aside className="w-96 shrink-0 overflow-y-auto border-l border-slate-200 bg-white p-4">
            {!selBlock ? (
              <>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Blocks on this page
                </p>
                <ul className="space-y-1.5">
                  {blocks.map((b, i) => (
                    <li
                      key={b.id}
                      className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5"
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left text-sm text-slate-800"
                        onClick={() => setSel(b.id)}
                      >
                        {catalog.blocks[b.type]?.label}
                        {typeof b.data.heading === 'string' &&
                        b.data.heading ? (
                          <span className="text-slate-400">
                            {' '}
                            · {b.data.heading}
                          </span>
                        ) : null}
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            className="oc-icon-btn p-0.5"
                            aria-label="Move up"
                            onClick={() => editBlocks(move(blocks, i, -1))}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            className="oc-icon-btn p-0.5"
                            aria-label="Move down"
                            onClick={() => editBlocks(move(blocks, i, 1))}
                          >
                            <ArrowDown size={12} />
                          </button>
                          <button
                            type="button"
                            className="oc-icon-btn p-0.5"
                            aria-label="Remove block"
                            onClick={() =>
                              editBlocks(blocks.filter((x) => x.id !== b.id))
                            }
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                {canEdit && (
                  <button
                    type="button"
                    className={`${btnGhost} mt-3 w-full justify-center`}
                    onClick={() => setAdding(true)}
                  >
                    <Plus size={14} /> Add block
                  </button>
                )}
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center">
                  <button
                    type="button"
                    className="mr-2 text-sm text-slate-500 underline"
                    onClick={() => setSel(null)}
                  >
                    All blocks
                  </button>
                  <p className="mr-auto font-semibold text-slate-900">
                    {catalog.blocks[selBlock.type]?.label}
                  </p>
                </div>
                <fieldset disabled={!canEdit} className="space-y-3">
                  {catalog.blocks[selBlock.type]?.fields.map((f) => (
                    <FieldEditor
                      key={`${selBlock.id}-${f.key}`}
                      f={f}
                      value={selBlock.data[f.key]}
                      formFields={catalog.form_fields}
                      onChange={(v) =>
                        editBlocks(
                          blocks.map((b) =>
                            b.id === selBlock.id
                              ? { ...b, data: { ...b.data, [f.key]: v } }
                              : b,
                          ),
                        )
                      }
                    />
                  ))}
                </fieldset>
              </div>
            )}
          </aside>
        </div>
      )}
      {adding && (
        <Modal title="Add a block" onClose={() => setAdding(false)}>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(catalog.blocks).map(([k, d]) => (
              <button
                key={k}
                type="button"
                className="rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:border-amber-400"
                onClick={() => {
                  const b = newBlock(k);
                  const footerAt = blocks.findIndex((x) => x.type === 'footer');
                  const at =
                    k === 'header'
                      ? 0
                      : footerAt >= 0 && k !== 'footer'
                        ? footerAt
                        : blocks.length;
                  editBlocks([...blocks.slice(0, at), b, ...blocks.slice(at)]);
                  setSel(b.id);
                  setAdding(false);
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function SiteSettings({
  authFetch,
  site,
  canEdit,
  onSaved,
}: {
  authFetch: AuthFetch;
  site: Site;
  canEdit: boolean;
  onSaved: (s: Site) => void;
}) {
  const [f, setF] = useState({
    name: site.name,
    slug: site.slug,
    kind: site.kind,
    color: site.theme.color || '#b8892f',
    font: site.theme.font || 'system',
    mode: site.theme.mode || 'light',
    seo_title: site.seo.title || '',
    seo_description: site.seo.description || '',
  });
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  return (
    <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto p-6">
      <fieldset
        disabled={!canEdit}
        className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"
      >
        <Field id="st-name" title="Name">
          <input
            id="st-name"
            className={input}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <Field
          id="st-slug"
          title="Link name"
          hint={siteUrl(f.slug || 'your-site')}
        >
          <input
            id="st-slug"
            className={input}
            value={f.slug}
            onChange={(e) =>
              setF({
                ...f,
                slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
              })
            }
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="st-kind" title="Type">
            <select
              id="st-kind"
              className={input}
              value={f.kind}
              onChange={(e) =>
                setF({ ...f, kind: e.target.value as Site['kind'] })
              }
            >
              <option value="website">Website (menu between pages)</option>
              <option value="funnel">Funnel (steps in order)</option>
            </select>
          </Field>
          <Field id="st-color" title="Brand colour">
            <input
              id="st-color"
              type="color"
              className="h-10 w-full rounded-lg border border-slate-200"
              value={f.color}
              onChange={(e) => setF({ ...f, color: e.target.value })}
            />
          </Field>
          <Field id="st-font" title="Font">
            <select
              id="st-font"
              className={input}
              value={f.font}
              onChange={(e) => setF({ ...f, font: e.target.value })}
            >
              <option value="system">Modern</option>
              <option value="serif">Classic serif</option>
              <option value="rounded">Rounded</option>
              <option value="mono">Monospace</option>
            </select>
          </Field>
          <Field id="st-mode" title="Background">
            <select
              id="st-mode"
              className={input}
              value={f.mode}
              onChange={(e) => setF({ ...f, mode: e.target.value })}
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </Field>
        </div>
        <Field id="st-seo-t" title="Search engine title">
          <input
            id="st-seo-t"
            className={input}
            value={f.seo_title}
            onChange={(e) => setF({ ...f, seo_title: e.target.value })}
          />
        </Field>
        <Field id="st-seo-d" title="Search engine description">
          <textarea
            id="st-seo-d"
            rows={2}
            className={input}
            value={f.seo_description}
            onChange={(e) => setF({ ...f, seo_description: e.target.value })}
          />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        {saved && (
          <Notice kind="ok">
            Saved. Theme changes show on the live site after you update it.
          </Notice>
        )}
        <button
          type="button"
          className={btnPrimary}
          onClick={async () => {
            setError('');
            setSaved(false);
            try {
              onSaved(
                await api<Site>(authFetch, `/api/sites/${site.id}`, 'PATCH', {
                  name: f.name,
                  slug: f.slug,
                  kind: f.kind,
                  theme: { color: f.color, font: f.font, mode: f.mode },
                  seo: { title: f.seo_title, description: f.seo_description },
                }),
              );
              setSaved(true);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Save settings
        </button>
      </fieldset>
      {canEdit && (
        <button
          type="button"
          className={`${btnGhost} mt-4 text-red-600`}
          onClick={async () => {
            if (
              window.confirm(
                `Delete “${site.name}” and all its pages and form entries?`,
              )
            ) {
              await api(authFetch, `/api/sites/${site.id}`, 'DELETE');
              window.location.reload();
            }
          }}
        >
          <Trash2 size={14} /> Delete site
        </button>
      )}
    </div>
  );
}

function Entries({
  authFetch,
  siteId,
}: {
  authFetch: AuthFetch;
  siteId: string;
}) {
  const [rows, setRows] = useState<Submission[] | null>(null);
  useEffect(() => {
    void api<Submission[]>(authFetch, `/api/sites/${siteId}/submissions`)
      .then(setRows)
      .catch(() => setRows([]));
  }, [authFetch, siteId]);
  const download = async () => {
    const r = await authFetch(`/api/sites/${siteId}/submissions.csv`);
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = 'form-entries.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto p-6">
      <div className="mb-3 flex items-center">
        <p className="mr-auto text-sm text-slate-500">
          Each entry is also saved as a contact.
        </p>
        {rows && rows.length > 0 && (
          <button
            type="button"
            className={btnGhost}
            onClick={() => void download()}
          >
            <Copy size={14} /> Export CSV
          </button>
        )}
      </div>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {rows?.map((r) => (
          <li key={r.id} className="px-4 py-3">
            <div className="flex items-baseline gap-2">
              <p className="mr-auto font-medium text-slate-900">
                {r.data.name || r.data.email || r.data.phone}
              </p>
              <span className="text-xs text-slate-500">
                {new Date(r.created_at).toLocaleString()}
              </span>
            </div>
            <p className="text-sm text-slate-600">
              {[r.data.email, r.data.phone, r.data.company]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {r.data.message && (
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                {r.data.message}
              </p>
            )}
            <p className="text-xs text-slate-400">
              {r.form_name}
              {r.page_title ? ` · ${r.page_title}` : ''}
            </p>
          </li>
        ))}
        {rows && !rows.length && (
          <li className="px-4 py-8 text-center text-sm text-slate-400">
            No form entries yet.
          </li>
        )}
      </ul>
    </div>
  );
}
