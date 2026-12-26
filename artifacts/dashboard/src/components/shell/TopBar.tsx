import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bell,
  CheckCircle2,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  Search,
  Sun,
  UserPlus,
} from 'lucide-react';
import type { ThemePref } from '../../lib/theme';
import { initials } from './Sidebar';

export interface ActivityConv {
  id: string;
  visitor_name: string;
  subject?: string | null;
  unread?: number;
  assigned_agent_id?: string | null;
  status: string;
}

function useOutside<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      document.removeEventListener('keydown', k);
    };
  }, [open, close]);
  return ref;
}

export interface TopBarProps {
  title: string;
  icon?: ReactNode;
  onMenu: () => void;
  onSearch: () => void;
  unread: number;
  unassigned: number;
  recentActivity: ActivityConv[];
  onSelectConv: (id: string) => void;
  onViewInbox: () => void;
  themePref: ThemePref;
  themeMode: 'light' | 'dark';
  onTheme: (t: ThemePref) => void;
  agent: {
    name: string;
    email: string;
    role: string;
    isSuperAdmin?: boolean;
  } | null;
  onLogout: () => void;
  extra?: ReactNode;
}

export function TopBar(p: TopBarProps) {
  const [bell, setBell] = useState(false);
  const [menu, setMenu] = useState(false);
  const bellRef = useOutside<HTMLDivElement>(bell, () => setBell(false));
  const menuRef = useOutside<HTMLDivElement>(menu, () => setMenu(false));
  const total = p.unread + p.unassigned;
  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <header className="oc-topbar sticky top-0 z-30 flex items-center gap-2 h-14 px-3 sm:px-5 shrink-0">
      <button
        type="button"
        onClick={p.onMenu}
        className="oc-icon-btn p-2 lg:hidden"
        aria-label="Open menu"
      >
        <Menu size={19} />
      </button>
      <div className="flex items-center gap-2 min-w-0">
        {p.icon && (
          <span className="oc-accent-text hidden sm:inline-flex">{p.icon}</span>
        )}
        <h1 className="text-[15px] font-semibold truncate oc-text">
          {p.title}
        </h1>
      </div>

      <button
        type="button"
        onClick={p.onSearch}
        className="oc-input ml-auto sm:ml-6 flex items-center gap-2 h-9 rounded-lg px-3 text-xs oc-text-3 sm:w-72 hover:border-[var(--oc-border-strong)]"
        aria-label="Search"
      >
        <Search size={14} />
        <span className="hidden sm:inline truncate whitespace-nowrap">
          Search pages and conversations…
        </span>
        <span className="hidden sm:inline ml-auto oc-kbd whitespace-nowrap shrink-0">
          {isMac ? '⌘' : 'Ctrl'} K
        </span>
      </button>

      <div className="flex items-center gap-1 sm:ml-auto">
        {p.extra}
        <button
          type="button"
          onClick={() => p.onTheme(p.themeMode === 'dark' ? 'light' : 'dark')}
          className="oc-icon-btn p-2"
          title={
            p.themeMode === 'dark'
              ? 'Switch to light mode'
              : 'Switch to dark mode'
          }
          aria-label="Toggle theme"
        >
          {p.themeMode === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>

        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setBell((o) => !o)}
            className="oc-icon-btn p-2 relative"
            aria-label="Notifications"
          >
            <Bell size={17} />
            {total > 0 && (
              <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                {total > 99 ? '99+' : total}
              </span>
            )}
          </button>
          {bell && (
            <div className="oc-popover absolute right-0 top-full mt-2 w-80 overflow-hidden z-50">
              <div className="px-4 py-3 border-b oc-border flex items-center justify-between">
                <span className="text-sm font-semibold oc-text">
                  Notifications
                </span>
                <div className="flex gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-600">
                    <MessageSquare size={10} /> {p.unread}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
                    <UserPlus size={10} /> {p.unassigned}
                  </span>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {p.recentActivity.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <CheckCircle2
                      size={20}
                      className="mx-auto mb-2 text-emerald-500"
                    />
                    <p className="text-xs oc-text-3">All caught up</p>
                  </div>
                ) : (
                  p.recentActivity.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        p.onSelectConv(c.id);
                        setBell(false);
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-slate-50 border-b oc-border last:border-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate oc-text">
                          {c.visitor_name}
                        </span>
                        <span className="flex gap-1 shrink-0">
                          {(c.unread ?? 0) > 0 && (
                            <span className="bg-red-500 text-white text-[9px] font-bold rounded-full px-1.5 py-0.5 leading-none">
                              {c.unread}
                            </span>
                          )}
                          {!c.assigned_agent_id && c.status !== 'closed' && (
                            <span className="bg-amber-500 text-white text-[9px] font-bold rounded-full px-1.5 py-0.5 leading-none">
                              OPEN
                            </span>
                          )}
                        </span>
                      </div>
                      <p className="text-[11px] truncate oc-text-3 mt-0.5">
                        {c.subject || '(No subject)'}
                      </p>
                    </button>
                  ))
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  p.onViewInbox();
                  setBell(false);
                }}
                className="w-full px-4 py-2.5 text-xs font-medium text-left border-t oc-border oc-accent-text hover:bg-slate-50"
              >
                View all in inbox →
              </button>
            </div>
          )}
        </div>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenu((o) => !o)}
            className="ml-1 w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold oc-accent-bg"
            aria-label="Account menu"
          >
            {initials(p.agent?.name)}
          </button>
          {menu && (
            <div className="oc-popover absolute right-0 top-full mt-2 w-64 z-50 overflow-hidden">
              <div className="px-4 py-3 border-b oc-border">
                <p className="text-sm font-semibold truncate oc-text">
                  {p.agent?.name}
                </p>
                <p className="text-xs truncate oc-text-3">{p.agent?.email}</p>
              </div>
              <div className="p-2">
                <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider oc-text-3">
                  Theme
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['light', <Sun size={14} key="l" />, 'Light'],
                      ['dark', <Moon size={14} key="d" />, 'Dark'],
                      ['system', <Monitor size={14} key="s" />, 'System'],
                    ] as const
                  ).map(([v, icon, label]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => p.onTheme(v)}
                      className={`flex flex-col items-center gap-1 py-2 rounded-lg text-[11px] font-medium border ${p.themePref === v ? 'border-[var(--oc-accent)] oc-accent-text' : 'oc-border oc-text-2 hover:bg-slate-50'}`}
                    >
                      {icon}
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={p.onLogout}
                className="w-full flex items-center gap-2 px-4 py-2.5 text-sm border-t oc-border text-red-600 hover:bg-red-50"
              >
                <LogOut size={14} /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
