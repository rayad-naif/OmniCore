import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, MessageSquare, Search } from 'lucide-react';
import type { Section } from '../../lib/dashboardTypes';
import { searchNav, type NavGroup } from './navItems';
import type { ActivityConv } from './TopBar';

interface Result {
  id: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  groups,
  conversations,
  onNavigate,
  onSelectConv,
}: {
  open: boolean;
  onClose: () => void;
  groups: NavGroup[];
  conversations: ActivityConv[];
  onNavigate: (s: Section) => void;
  onSelectConv: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      window.setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);

  const results = useMemo<Result[]>(() => {
    const pages: Result[] = searchNav(groups, q).map((i) => ({
      id: `p:${i.key}`,
      label: i.label,
      hint: 'Page',
      icon: i.icon,
      run: () => onNavigate(i.key),
    }));
    const needle = q.trim().toLowerCase();
    const convs: Result[] = needle
      ? conversations
          .filter((c) =>
            `${c.visitor_name} ${c.subject ?? ''}`
              .toLowerCase()
              .includes(needle),
          )
          .slice(0, 8)
          .map((c) => ({
            id: `c:${c.id}`,
            label: c.visitor_name,
            hint: c.subject || 'Conversation',
            icon: <MessageSquare size={16} />,
            run: () => onSelectConv(c.id),
          }))
      : [];
    return [...pages, ...convs];
  }, [q, groups, conversations, onNavigate, onSelectConv]);

  if (!open) return null;
  const choose = (r?: Result) => {
    if (!r) return;
    r.run();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Search"
    >
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="oc-popover relative w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 h-14 border-b oc-border">
          <Search size={17} className="oc-text-3" />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(results[sel]);
              } else if (e.key === 'Escape') onClose();
            }}
            placeholder="Jump to a page or find a conversation…"
            className="flex-1 bg-transparent text-sm outline-none oc-text placeholder:text-slate-400"
            style={{ background: 'transparent' }}
          />
          <span className="oc-kbd">Esc</span>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2" role="listbox">
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm oc-text-3">
              No matches
            </li>
          )}
          {results.map((r, i) => (
            <li key={r.id} role="option" aria-selected={i === sel}>
              <button
                type="button"
                onMouseEnter={() => setSel(i)}
                onClick={() => choose(r)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left ${i === sel ? 'bg-slate-100' : ''}`}
              >
                <span className="oc-text-2">{r.icon}</span>
                <span className="text-sm font-medium oc-text truncate">
                  {r.label}
                </span>
                <span className="ml-auto text-[11px] oc-text-3 truncate max-w-[45%]">
                  {r.hint}
                </span>
                {i === sel && (
                  <CornerDownLeft size={13} className="oc-text-3 shrink-0" />
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
