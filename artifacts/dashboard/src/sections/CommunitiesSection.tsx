import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  Pin,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type { AuthFetch } from './AuditLogSection';
import {
  api,
  btnDanger,
  btnGhost,
  btnPrimary,
  Field,
  input,
  Modal,
  money,
  Notice,
  toMajor,
  toMinor,
} from './pos/shared';

interface Community {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  join_policy: 'open' | 'approval' | 'paid';
  price: number | string;
  currency: string;
  level_names: string[];
  active: boolean;
  members?: number;
  pending?: number;
  posts?: number;
  portal_url: string;
  spaces?: { id: string; name: string; admin_only: boolean }[];
}
interface Member {
  id: string;
  email: string;
  name: string;
  role: string;
  status: string;
  points: number;
  level: number;
  joined_at: string;
}
interface Post {
  id: string;
  title: string;
  body: string;
  author: string;
  author_staff: boolean;
  space_name: string | null;
  pinned: boolean;
  likes: number;
  comments: number;
  created_at: string;
}
interface Course {
  id: string;
  title: string;
  description: string;
  min_level: number;
  published: boolean;
  lessons: number;
}
interface Lesson {
  id: string;
  title: string;
  published: boolean;
}
interface CourseTree extends Course {
  modules: { id: string; title: string; lessons: Lesson[] }[];
}
interface LessonFull {
  id: string;
  module_id: string;
  title: string;
  body: string;
  video_url: string;
  resources: { title: string; url: string }[];
  published: boolean;
}

const DEFAULT_LEVELS = [
  'Newcomer',
  'Member',
  'Regular',
  'Contributor',
  'Expert',
  'Leader',
  'Champion',
  'Legend',
  'Icon',
];
const POLICY: Record<Community['join_policy'], string> = {
  open: 'Free, anyone can join',
  approval: 'Free, admins approve each request',
  paid: 'Paid membership',
};

function FeedTab({ authFetch, c }: { authFetch: AuthFetch; c: Community }) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [draft, setDraft] = useState({
    title: '',
    body: '',
    space_id: c.spaces?.[0]?.id || '',
    pinned: false,
  });
  const [error, setError] = useState('');
  const load = useCallback(
    async () =>
      setPosts(
        await api<Post[]>(authFetch, `/api/communities/${c.id}/posts?limit=50`),
      ),
    [authFetch, c.id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <input
          className={input}
          placeholder="Title (optional)"
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          aria-label="Title"
        />
        <textarea
          className={`${input} min-h-[80px]`}
          placeholder="Post an announcement as an admin…"
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          aria-label="Post"
        />
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
            value={draft.space_id}
            onChange={(e) => setDraft({ ...draft, space_id: e.target.value })}
            aria-label="Space"
          >
            {(c.spaces || []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={draft.pinned}
              onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })}
            />{' '}
            Pin to top
          </label>
          <button
            type="button"
            className={`${btnPrimary} ml-auto`}
            disabled={!draft.body.trim()}
            onClick={async () => {
              setError('');
              try {
                await api(
                  authFetch,
                  `/api/communities/${c.id}/posts`,
                  'POST',
                  draft,
                );
                setDraft({ ...draft, title: '', body: '', pinned: false });
                void load();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Post
          </button>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
      {posts.map((p) => (
        <div
          key={p.id}
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-slate-900">{p.author}</span>
            {p.author_staff && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                Admin
              </span>
            )}
            <span className="text-xs text-slate-400">
              {new Date(p.created_at).toLocaleString()}
              {p.space_name ? ` · ${p.space_name}` : ''}
            </span>
            {p.pinned && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                Pinned
              </span>
            )}
            <div className="ml-auto flex gap-1">
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                aria-label={p.pinned ? 'Unpin' : 'Pin'}
                onClick={async () => {
                  await api(
                    authFetch,
                    `/api/communities/${c.id}/posts/${p.id}/pin`,
                    'POST',
                    { pinned: !p.pinned },
                  );
                  void load();
                }}
              >
                <Pin size={14} />
              </button>
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                aria-label="Delete post"
                onClick={async () => {
                  if (window.confirm('Delete this post and its comments?')) {
                    await api(
                      authFetch,
                      `/api/communities/${c.id}/posts/${p.id}`,
                      'DELETE',
                    );
                    void load();
                  }
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          {p.title && (
            <p className="mt-1 font-semibold text-slate-900">{p.title}</p>
          )}
          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
            {p.body}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            👍 {p.likes} · 💬 {p.comments}
          </p>
        </div>
      ))}
      {!posts.length && <p className="text-sm text-slate-400">No posts yet.</p>}
    </div>
  );
}

function MembersTab({ authFetch, c }: { authFetch: AuthFetch; c: Community }) {
  const [list, setList] = useState<Member[]>([]);
  const [status, setStatus] = useState('');
  const [emails, setEmails] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(
    async () =>
      setList(
        await api<Member[]>(
          authFetch,
          `/api/communities/${c.id}/members${status ? `?status=${status}` : ''}`,
        ),
      ),
    [authFetch, c.id, status],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const patch = async (m: Member, body: object) => {
    await api(
      authFetch,
      `/api/communities/${c.id}/members/${m.id}`,
      'PATCH',
      body,
    );
    void load();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-4">
        <input
          className={`${input} min-w-[240px] flex-1`}
          placeholder="Invite by email (comma separated)"
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
          aria-label="Invite emails"
        />
        <button
          type="button"
          className={btnPrimary}
          disabled={!emails.trim()}
          onClick={async () => {
            const r = await api<{ added: number }>(
              authFetch,
              `/api/communities/${c.id}/invite`,
              'POST',
              { emails },
            );
            setMsg(
              `${r.added} invited. They will get a sign-in link by email.`,
            );
            setEmails('');
            void load();
          }}
        >
          Invite
        </button>
        {msg && <p className="w-full text-sm text-emerald-700">{msg}</p>}
      </div>
      <select
        className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
        value={status}
        onChange={(e) => setStatus(e.target.value)}
        aria-label="Status"
      >
        <option value="">Everyone</option>
        <option value="pending">Waiting for approval</option>
        <option value="awaiting_payment">Waiting for payment</option>
        <option value="active">Active</option>
        <option value="banned">Banned</option>
      </select>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Member</th>
              <th className="px-4 py-2.5 font-medium">Level</th>
              <th className="px-4 py-2.5 font-medium">Role</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.id} className="border-t border-slate-100">
                <td className="px-4 py-2.5">
                  <div className="font-medium text-slate-900">
                    {m.name || m.email.split('@')[0]}
                  </div>
                  <div className="text-xs text-slate-500">{m.email}</div>
                </td>
                <td className="px-4 py-2.5 text-slate-600">
                  Lv {m.level} · {m.points} pts
                </td>
                <td className="px-4 py-2.5">
                  <select
                    className="rounded border border-slate-200 bg-white px-1.5 py-1 text-xs"
                    value={m.role}
                    onChange={(e) => void patch(m, { role: e.target.value })}
                    aria-label={`Role of ${m.email}`}
                  >
                    <option value="member">Member</option>
                    <option value="moderator">Moderator</option>
                    <option value="admin">Admin</option>
                  </select>
                </td>
                <td className="px-4 py-2.5 capitalize text-slate-600">
                  {m.status.replace('_', ' ')}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {m.status === 'pending' && (
                    <button
                      type="button"
                      className={btnPrimary}
                      onClick={() => void patch(m, { status: 'active' })}
                    >
                      Approve
                    </button>
                  )}
                  {m.status === 'active' && (
                    <button
                      type="button"
                      className={btnDanger}
                      onClick={() =>
                        window.confirm(`Ban ${m.email}?`) &&
                        void patch(m, { status: 'banned' })
                      }
                    >
                      Ban
                    </button>
                  )}
                  {m.status === 'banned' && (
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={() => void patch(m, { status: 'active' })}
                    >
                      Unban
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-400"
                >
                  No members here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function LessonEditor({
  authFetch,
  c,
  lessonId,
  moduleId,
  onClose,
  onSaved,
}: {
  authFetch: AuthFetch;
  c: Community;
  lessonId: string | null;
  moduleId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [l, setL] = useState<Partial<LessonFull>>({
    title: '',
    body: '',
    video_url: '',
    resources: [],
    published: true,
  });
  const [error, setError] = useState('');
  useEffect(() => {
    if (lessonId)
      void api<LessonFull>(
        authFetch,
        `/api/communities/${c.id}/lessons/${lessonId}`,
      ).then(setL);
  }, [authFetch, c.id, lessonId]);
  return (
    <Modal
      title={lessonId ? 'Edit lesson' : 'New lesson'}
      onClose={onClose}
      wide
    >
      <div className="space-y-3">
        <Field id="l-title" title="Title">
          <input
            id="l-title"
            className={input}
            value={l.title || ''}
            onChange={(e) => setL({ ...l, title: e.target.value })}
          />
        </Field>
        <Field
          id="l-video"
          title="Video link"
          hint="YouTube, Vimeo or Loom link, or a direct .mp4 file. Upload private videos to Vimeo or YouTube (unlisted) and paste the link."
        >
          <input
            id="l-video"
            className={input}
            value={l.video_url || ''}
            placeholder="https://www.youtube.com/watch?v=…"
            onChange={(e) => setL({ ...l, video_url: e.target.value })}
          />
        </Field>
        <Field id="l-body" title="Lesson text">
          <textarea
            id="l-body"
            className={`${input} min-h-[180px]`}
            value={l.body || ''}
            onChange={(e) => setL({ ...l, body: e.target.value })}
          />
        </Field>
        <Field title="Resources (downloads, links)">
          <div className="space-y-2">
            {(l.resources || []).map((r, i) => (
              <div key={i} className="flex gap-2">
                <input
                  className={input}
                  placeholder="Workbook PDF"
                  value={r.title}
                  onChange={(e) =>
                    setL({
                      ...l,
                      resources: (l.resources || []).map((x, j) =>
                        j === i ? { ...x, title: e.target.value } : x,
                      ),
                    })
                  }
                  aria-label="Resource name"
                />
                <input
                  className={input}
                  placeholder="https://…"
                  value={r.url}
                  onChange={(e) =>
                    setL({
                      ...l,
                      resources: (l.resources || []).map((x, j) =>
                        j === i ? { ...x, url: e.target.value } : x,
                      ),
                    })
                  }
                  aria-label="Resource link"
                />
                <button
                  type="button"
                  className="oc-icon-btn p-1.5"
                  aria-label="Remove resource"
                  onClick={() =>
                    setL({
                      ...l,
                      resources: (l.resources || []).filter((_, j) => j !== i),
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
                setL({
                  ...l,
                  resources: [...(l.resources || []), { title: '', url: '' }],
                })
              }
            >
              + Add a resource
            </button>
          </div>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={l.published !== false}
            onChange={(e) => setL({ ...l, published: e.target.checked })}
          />{' '}
          Published
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex gap-2">
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              setError('');
              try {
                if (lessonId)
                  await api(
                    authFetch,
                    `/api/communities/${c.id}/lessons/${lessonId}`,
                    'PATCH',
                    { ...l, module_id: l.module_id || moduleId },
                  );
                else
                  await api(
                    authFetch,
                    `/api/communities/${c.id}/modules/${moduleId}/lessons`,
                    'POST',
                    l,
                  );
                onSaved();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Save lesson
          </button>
          {lessonId && (
            <button
              type="button"
              className={btnDanger}
              onClick={async () => {
                if (window.confirm('Delete this lesson?')) {
                  await api(
                    authFetch,
                    `/api/communities/${c.id}/lessons/${lessonId}`,
                    'DELETE',
                  );
                  onSaved();
                }
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function CourseModal({
  authFetch,
  c,
  levels,
  course,
  onClose,
  onSaved,
}: {
  authFetch: AuthFetch;
  c: Community;
  levels: string[];
  course: Partial<Course>;
  onClose: () => void;
  onSaved: (id: string | null) => void;
}) {
  const [edit, setEdit] = useState(course);
  const [error, setError] = useState('');
  return (
    <Modal title={edit.id ? 'Course settings' : 'New course'} onClose={onClose}>
      <div className="space-y-3">
        <Field id="c-title" title="Title">
          <input
            id="c-title"
            className={input}
            value={edit.title || ''}
            onChange={(e) => setEdit({ ...edit, title: e.target.value })}
          />
        </Field>
        <Field id="c-desc" title="Description">
          <textarea
            id="c-desc"
            className={`${input} min-h-[70px]`}
            value={edit.description || ''}
            onChange={(e) => setEdit({ ...edit, description: e.target.value })}
          />
        </Field>
        <Field id="c-lvl" title="Unlocks at level">
          <select
            id="c-lvl"
            className={input}
            value={edit.min_level || 1}
            onChange={(e) =>
              setEdit({ ...edit, min_level: Number(e.target.value) })
            }
          >
            {levels.map((n, i) => (
              <option key={i} value={i + 1}>
                Level {i + 1} · {n}
                {i === 0 ? ' (everyone)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={Boolean(edit.published)}
            onChange={(e) => setEdit({ ...edit, published: e.target.checked })}
          />{' '}
          Published (members can see it)
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex gap-2">
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              setError('');
              try {
                const saved = await api<Course>(
                  authFetch,
                  edit.id
                    ? `/api/communities/${c.id}/courses/${edit.id}`
                    : `/api/communities/${c.id}/courses`,
                  edit.id ? 'PATCH' : 'POST',
                  edit,
                );
                onSaved(saved.id);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Save
          </button>
          {edit.id && (
            <button
              type="button"
              className={btnDanger}
              onClick={async () => {
                if (window.confirm('Delete this course and all its lessons?')) {
                  await api(
                    authFetch,
                    `/api/communities/${c.id}/courses/${edit.id}`,
                    'DELETE',
                  );
                  onSaved(null);
                }
              }}
            >
              Delete course
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ClassroomTab({
  authFetch,
  c,
}: {
  authFetch: AuthFetch;
  c: Community;
}) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [open, setOpen] = useState<CourseTree | null>(null);
  const [edit, setEdit] = useState<Partial<Course> | null>(null);
  const [lesson, setLesson] = useState<{
    id: string | null;
    moduleId: string;
  } | null>(null);
  const load = useCallback(
    async () =>
      setCourses(
        await api<Course[]>(authFetch, `/api/communities/${c.id}/courses`),
      ),
    [authFetch, c.id],
  );
  const reopen = useCallback(
    async (id: string) =>
      setOpen(
        await api<CourseTree>(
          authFetch,
          `/api/communities/${c.id}/courses/${id}`,
        ),
      ),
    [authFetch, c.id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const levels = c.level_names?.length ? c.level_names : DEFAULT_LEVELS;
  if (open)
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="oc-icon-btn p-2"
            aria-label="Back to courses"
            onClick={() => {
              setOpen(null);
              void load();
            }}
          >
            <ArrowLeft size={18} />
          </button>
          <h3 className="mr-auto text-base font-semibold text-slate-900">
            {open.title}{' '}
            {!open.published && (
              <span className="text-xs font-normal text-slate-400">
                (draft)
              </span>
            )}
          </h3>
          <button
            type="button"
            className={btnGhost}
            onClick={() => setEdit(open)}
          >
            Course settings
          </button>
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              const t = window.prompt(
                'Module title',
                `Module ${open.modules.length + 1}`,
              );
              if (t) {
                await api(
                  authFetch,
                  `/api/communities/${c.id}/courses/${open.id}/modules`,
                  'POST',
                  { title: t },
                );
                void reopen(open.id);
              }
            }}
          >
            <Plus size={15} /> Module
          </button>
        </div>
        {open.modules.map((m) => (
          <div
            key={m.id}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center gap-2">
              <p className="mr-auto font-medium text-slate-900">{m.title}</p>
              <button
                type="button"
                className="text-xs font-medium text-amber-700 hover:underline"
                onClick={() => setLesson({ id: null, moduleId: m.id })}
              >
                + Lesson
              </button>
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                aria-label="Rename module"
                onClick={async () => {
                  const t = window.prompt('Module title', m.title);
                  if (t) {
                    await api(
                      authFetch,
                      `/api/communities/${c.id}/modules/${m.id}`,
                      'PATCH',
                      { title: t },
                    );
                    void reopen(open.id);
                  }
                }}
              >
                ✎
              </button>
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                aria-label="Delete module"
                onClick={async () => {
                  if (window.confirm('Delete this module and its lessons?')) {
                    await api(
                      authFetch,
                      `/api/communities/${c.id}/modules/${m.id}`,
                      'DELETE',
                    );
                    void reopen(open.id);
                  }
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
            <ul className="mt-2 divide-y divide-slate-100">
              {m.lessons.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    className="w-full py-2 text-left text-sm text-slate-700 hover:text-slate-900"
                    onClick={() => setLesson({ id: l.id, moduleId: m.id })}
                  >
                    {l.title}
                    {!l.published && (
                      <span className="ml-1 text-xs text-slate-400">
                        (draft)
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {!m.lessons.length && (
                <li className="py-2 text-sm text-slate-400">No lessons yet.</li>
              )}
            </ul>
          </div>
        ))}
        {!open.modules.length && (
          <p className="text-sm text-slate-400">
            Add a module, then lessons inside it.
          </p>
        )}
        {lesson && (
          <LessonEditor
            authFetch={authFetch}
            c={c}
            lessonId={lesson.id}
            moduleId={lesson.moduleId}
            onClose={() => setLesson(null)}
            onSaved={() => {
              setLesson(null);
              void reopen(open.id);
            }}
          />
        )}
        {edit && (
          <CourseModal
            authFetch={authFetch}
            c={c}
            levels={levels}
            course={edit}
            onClose={() => setEdit(null)}
            onSaved={(id) => {
              setEdit(null);
              void load();
              if (id) void reopen(id);
              else setOpen(null);
            }}
          />
        )}
      </div>
    );
  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <p className="mr-auto text-sm text-slate-500">
          Courses appear in the members' Classroom. Lock a course until members
          reach a level.
        </p>
        <button
          type="button"
          className={btnPrimary}
          onClick={() =>
            setEdit({
              title: '',
              description: '',
              min_level: 1,
              published: false,
            })
          }
        >
          <Plus size={15} /> New course
        </button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {courses.map((co) => (
          <button
            key={co.id}
            type="button"
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-amber-300"
            onClick={() => void reopen(co.id)}
          >
            <p className="font-medium text-slate-900">
              {co.title}{' '}
              {!co.published && (
                <span className="text-xs font-normal text-slate-400">
                  (draft)
                </span>
              )}
            </p>
            <p className="text-sm text-slate-500">
              {co.lessons} lessons
              {co.min_level > 1 ? ` · unlocks at level ${co.min_level}` : ''}
            </p>
          </button>
        ))}
        {!courses.length && (
          <p className="text-sm text-slate-400">No courses yet.</p>
        )}
      </div>
      {edit && (
        <CourseModal
          authFetch={authFetch}
          c={c}
          levels={levels}
          course={edit}
          onClose={() => setEdit(null)}
          onSaved={(id) => {
            setEdit(null);
            void load();
            if (id) void reopen(id);
            else setOpen(null);
          }}
        />
      )}
    </div>
  );
}

function SettingsTab({
  authFetch,
  c,
  onSaved,
}: {
  authFetch: AuthFetch;
  c: Community;
  onSaved: (c: Community) => void;
}) {
  const [f, setF] = useState({
    ...c,
    priceText: toMajor(c.price, c.currency),
    level_names: c.level_names?.length ? c.level_names : DEFAULT_LEVELS,
  });
  const [spaces, setSpaces] = useState(c.spaces || []);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const save = async () => {
    try {
      const saved = await api<Community>(
        authFetch,
        `/api/communities/${c.id}`,
        'PATCH',
        { ...f, price: toMinor(f.priceText, f.currency) },
      );
      const sp = await api<Community['spaces']>(
        authFetch,
        `/api/communities/${c.id}/spaces`,
        'PUT',
        { spaces },
      );
      setMsg({ kind: 'ok', text: 'Saved.' });
      onSaved({ ...saved, spaces: sp });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  };
  return (
    <div className="max-w-2xl space-y-4">
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <Field id="s-name" title="Name">
          <input
            id="s-name"
            className={input}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <Field id="s-desc" title="About (shown before people join)">
          <textarea
            id="s-desc"
            className={`${input} min-h-[80px]`}
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="s-pol" title="Who can join">
            <select
              id="s-pol"
              className={input}
              value={f.join_policy}
              onChange={(e) =>
                setF({
                  ...f,
                  join_policy: e.target.value as Community['join_policy'],
                })
              }
            >
              {Object.entries(POLICY).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          {f.join_policy === 'paid' && (
            <Field
              id="s-price"
              title={`Price (${f.currency.toUpperCase()}, one-time)`}
              hint="Paid through your processors under Invoices & Payments."
            >
              <input
                id="s-price"
                className={input}
                value={f.priceText}
                onChange={(e) => setF({ ...f, priceText: e.target.value })}
              />
            </Field>
          )}
          <Field id="s-slug" title="Link name">
            <input
              id="s-slug"
              className={input}
              value={f.slug}
              onChange={(e) => setF({ ...f, slug: e.target.value })}
            />
          </Field>
          <Field id="s-color" title="Colour">
            <input
              id="s-color"
              type="color"
              className="h-9 w-16 rounded border border-slate-200"
              value={f.color}
              onChange={(e) => setF({ ...f, color: e.target.value })}
            />
          </Field>
        </div>
        <Field title="Spaces (feed categories)">
          <div className="space-y-2">
            {spaces.map((s, i) => (
              <div key={s.id || i} className="flex items-center gap-2">
                <input
                  className={input}
                  value={s.name}
                  onChange={(e) =>
                    setSpaces(
                      spaces.map((x, j) =>
                        j === i ? { ...x, name: e.target.value } : x,
                      ),
                    )
                  }
                  aria-label="Space name"
                />
                <label className="flex shrink-0 items-center gap-1 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={s.admin_only}
                    onChange={(e) =>
                      setSpaces(
                        spaces.map((x, j) =>
                          j === i ? { ...x, admin_only: e.target.checked } : x,
                        ),
                      )
                    }
                  />
                  Admins only
                </label>
                <button
                  type="button"
                  className="oc-icon-btn p-1.5"
                  aria-label="Remove space"
                  onClick={() => setSpaces(spaces.filter((_, j) => j !== i))}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-xs font-medium text-amber-700 hover:underline"
              onClick={() =>
                setSpaces([...spaces, { id: '', name: '', admin_only: false }])
              }
            >
              + Add a space
            </button>
          </div>
        </Field>
        <Field title="Level names">
          <div className="grid gap-2 sm:grid-cols-3">
            {f.level_names.map((n, i) => (
              <input
                key={i}
                className={input}
                value={n}
                onChange={(e) =>
                  setF({
                    ...f,
                    level_names: f.level_names.map((x, j) =>
                      j === i ? e.target.value : x,
                    ),
                  })
                }
                aria-label={`Level ${i + 1} name`}
              />
            ))}
          </div>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={f.active}
            onChange={(e) => setF({ ...f, active: e.target.checked })}
          />{' '}
          Community is open
        </label>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => void save()}
        >
          Save settings
        </button>
      </div>
    </div>
  );
}

export function CommunitiesSection({
  authFetch,
  canEdit,
}: {
  authFetch: AuthFetch;
  canEdit: boolean;
}) {
  const [list, setList] = useState<Community[]>([]);
  const [open, setOpen] = useState<Community | null>(null);
  const [tab, setTab] = useState<'feed' | 'members' | 'classroom' | 'settings'>(
    'feed',
  );
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(
    async () => setList(await api<Community[]>(authFetch, '/api/communities')),
    [authFetch],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const openOne = async (id: string) => {
    setTab('feed');
    setOpen(await api<Community>(authFetch, `/api/communities/${id}`));
  };
  if (open)
    return (
      <div className="h-full w-full min-w-0 flex-1 overflow-auto">
        <div className="border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-2 py-3">
            <button
              type="button"
              className="oc-icon-btn p-2"
              aria-label="Back to communities"
              onClick={() => {
                setOpen(null);
                void load();
              }}
            >
              <ArrowLeft size={18} />
            </button>
            <h2 className="text-base font-semibold text-slate-900">
              {open.name}
            </h2>
            <div className="ml-auto flex gap-1">
              <code className="hidden max-w-xs truncate rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-700 sm:block">
                {open.portal_url}
              </code>
              <button
                type="button"
                className="oc-icon-btn p-1.5"
                aria-label="Copy member link"
                onClick={() =>
                  void navigator.clipboard?.writeText(open.portal_url)
                }
              >
                <Copy size={14} />
              </button>
              <a
                className="oc-icon-btn p-1.5"
                href={open.portal_url}
                target="_blank"
                rel="noreferrer"
                aria-label="Open the member portal"
              >
                <ExternalLink size={14} />
              </a>
            </div>
          </div>
          <div className="flex gap-1 overflow-x-auto">
            {(['feed', 'members', 'classroom', 'settings'] as const)
              .filter((t) => canEdit || t === 'feed' || t === 'members')
              .map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium capitalize ${tab === t ? 'border-amber-500 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
                >
                  {t}
                </button>
              ))}
          </div>
        </div>
        <div className="p-4 sm:p-6">
          {tab === 'feed' && <FeedTab authFetch={authFetch} c={open} />}
          {tab === 'members' && <MembersTab authFetch={authFetch} c={open} />}
          {tab === 'classroom' && (
            <ClassroomTab authFetch={authFetch} c={open} />
          )}
          {tab === 'settings' && (
            <SettingsTab
              authFetch={authFetch}
              c={open}
              onSaved={(c) => setOpen({ ...open, ...c })}
            />
          )}
        </div>
      </div>
    );
  return (
    <div className="h-full w-full min-w-0 flex-1 overflow-auto p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="text-base font-semibold text-slate-900">
            Communities
          </h2>
          <p className="text-sm text-slate-500">
            Groups with a feed, courses, levels and a leaderboard. Members sign
            in with an email link; they don't need a staff account.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setCreating(true)}
          >
            <Plus size={15} /> New community
          </button>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => void openOne(c.id)}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-amber-300"
            style={{ borderTop: `4px solid ${c.color}` }}
          >
            <p className="font-semibold text-slate-900">
              {c.name}
              {!c.active && (
                <span className="ml-1 text-xs font-normal text-slate-400">
                  (closed)
                </span>
              )}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
              <Users size={14} /> {c.members} members · {c.posts} posts
              {c.pending ? ` · ${c.pending} waiting` : ''}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {c.join_policy === 'paid'
                ? money(Number(c.price), c.currency)
                : POLICY[c.join_policy]}
            </p>
          </button>
        ))}
        {!list.length && (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 md:col-span-2">
            No communities yet. Create one for your customers, students or
            members.
          </div>
        )}
      </div>
      {creating && (
        <Modal title="New community" onClose={() => setCreating(false)}>
          <div className="space-y-3">
            <Field id="n-name" title="Name">
              <input
                id="n-name"
                className={input}
                value={name}
                placeholder="Acme Academy"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            {error && <Notice kind="error">{error}</Notice>}
            <button
              type="button"
              className={btnPrimary}
              disabled={!name.trim()}
              onClick={async () => {
                setError('');
                try {
                  const c = await api<Community>(
                    authFetch,
                    '/api/communities',
                    'POST',
                    { name },
                  );
                  setCreating(false);
                  setName('');
                  void load();
                  void openOne(c.id);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Create
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
