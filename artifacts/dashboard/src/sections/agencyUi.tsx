/** Small shared pieces of the agency console. */
const btn =
  'h-8 px-3 text-xs rounded-lg font-medium inline-flex items-center gap-1.5 disabled:opacity-50';
export const primary = `${btn} bg-sky-600 text-white hover:bg-sky-700`;
export const ghost = `${btn} border border-slate-200 bg-white text-slate-600 hover:bg-slate-50`;
export const danger = `${btn} border border-red-200 bg-white text-red-600 hover:bg-red-50`;
export const field =
  'w-full h-9 px-3 text-sm border border-slate-200 rounded-lg bg-white';
export const card = 'bg-white border border-slate-200 rounded-xl p-5';
export type Msg = { ok: boolean; text: string } | null;

export async function errorOf(r: Response) {
  const d = await r.json().catch(() => ({}));
  return (d as { error?: string }).error || `HTTP ${r.status}`;
}

export function Banner({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <div
      className={`p-3 rounded-lg text-xs mb-4 ${msg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}
    >
      {msg.text}
    </div>
  );
}
