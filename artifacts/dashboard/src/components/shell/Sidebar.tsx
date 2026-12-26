import { useState, type ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight, Link2, LogOut } from 'lucide-react';
import type { Section } from '../../lib/dashboardTypes';
import type { NavGroup } from './navItems';

export interface CustomLink {
  label: string;
  url: string;
  openIn?: string;
}

export interface SidebarProps {
  groups: NavGroup[];
  active: Section;
  onNavigate: (s: Section) => void;
  badges: Partial<Record<Section, { count: number; tone: 'red' | 'amber' }[]>>;
  logo: ReactNode;
  appName: string;
  tagline: string;
  customLinks: CustomLink[];
  onOpenCustom: (l: CustomLink) => void;
  agent: {
    name: string;
    email: string;
    role: string;
    isSuperAdmin?: boolean;
  } | null;
  onLogout: () => void;
  /** Mobile drawer: never collapsed. */
  mobile?: boolean;
}

const COLLAPSE_KEY = 'oc-nav-collapsed';
function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function Badge({ count, tone }: { count: number; tone: 'red' | 'amber' }) {
  return (
    <span
      className={`min-w-[18px] text-center text-[10px] font-bold rounded-full px-1.5 py-0.5 leading-none text-white ${tone === 'red' ? 'bg-red-500' : 'bg-amber-500'}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

export function initials(name?: string) {
  const parts = (name || '?').trim().split(/\s+/);
  return (
    (
      (parts[0]?.[0] || '') +
      (parts.length > 1 ? parts[parts.length - 1][0] : '')
    ).toUpperCase() || '?'
  );
}

export function Sidebar(p: SidebarProps) {
  const [collapsedPref, setCollapsed] = useState(readCollapsed);
  const collapsed = !p.mobile && collapsedPref;
  const toggle = () => {
    const next = !collapsedPref;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };
  const role = p.agent?.isSuperAdmin ? 'Super Admin' : p.agent?.role;

  return (
    <aside
      className={`oc-nav flex flex-col h-full shrink-0 transition-[width] duration-200 ${collapsed ? 'w-[68px]' : 'w-60'}`}
      aria-label="Main navigation"
    >
      <div
        className={`flex items-center gap-2.5 h-14 px-4 ${collapsed ? 'justify-center px-0' : ''}`}
      >
        {p.logo}
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold tracking-wide leading-none truncate oc-text">
              {p.appName}
            </p>
            <p className="text-[10px] mt-1 oc-text-3 truncate">{p.tagline}</p>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-3">
        {p.groups.map((g) => (
          <div key={g.id} className="mt-3 first:mt-1">
            {!collapsed && (
              <p className="oc-nav-group px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em]">
                {g.label}
              </p>
            )}
            {collapsed && <div className="mx-3 mb-2 border-t oc-border" />}
            <div className="space-y-0.5">
              {g.items.map((item) => {
                const badges = p.badges[item.key] || [];
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-active={p.active === item.key}
                    onClick={() => p.onNavigate(item.key)}
                    title={collapsed ? item.label : undefined}
                    className={`oc-nav-item relative w-full flex items-center gap-2.5 rounded-lg text-[13px] font-medium transition-colors ${collapsed ? 'justify-center h-10' : 'px-3 h-9'}`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    {!collapsed && (
                      <span className="truncate">{item.label}</span>
                    )}
                    {!collapsed && badges.length > 0 && (
                      <span className="ml-auto flex gap-1">
                        {badges.map((b, i) => (
                          <Badge key={i} {...b} />
                        ))}
                      </span>
                    )}
                    {collapsed && badges.length > 0 && (
                      <span
                        className={`absolute top-1.5 right-2.5 w-2 h-2 rounded-full ${badges[0].tone === 'red' ? 'bg-red-500' : 'bg-amber-500'}`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {p.customLinks.length > 0 && (
          <div className="mt-3">
            {!collapsed && (
              <p className="oc-nav-group px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em]">
                Links
              </p>
            )}
            {p.customLinks.map((link) =>
              link.openIn === 'tab' ? (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={collapsed ? link.label : undefined}
                  className={`oc-nav-item relative w-full flex items-center gap-2.5 rounded-lg text-[13px] font-medium ${collapsed ? 'justify-center h-10' : 'px-3 h-9'}`}
                >
                  <Link2 size={16} />
                  {!collapsed && <span className="truncate">{link.label}</span>}
                </a>
              ) : (
                <button
                  key={link.url}
                  type="button"
                  onClick={() => p.onOpenCustom(link)}
                  title={collapsed ? link.label : undefined}
                  className={`oc-nav-item relative w-full flex items-center gap-2.5 rounded-lg text-[13px] font-medium ${collapsed ? 'justify-center h-10' : 'px-3 h-9'}`}
                >
                  <Link2 size={16} />
                  {!collapsed && <span className="truncate">{link.label}</span>}
                </button>
              ),
            )}
          </div>
        )}
      </nav>

      <div className="border-t oc-border p-2">
        {!collapsed ? (
          <div className="flex items-center gap-2.5 px-2 py-2">
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold oc-accent-bg shrink-0">
              {initials(p.agent?.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold truncate oc-text">
                {p.agent?.name}
              </p>
              <p className="text-[10px] truncate oc-text-3 capitalize">
                {role}
              </p>
            </div>
            <button
              type="button"
              onClick={p.onLogout}
              className="oc-icon-btn p-1.5"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={15} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={p.onLogout}
            className="oc-icon-btn w-full h-10 flex items-center justify-center"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={15} />
          </button>
        )}
        {!p.mobile && (
          <button
            type="button"
            onClick={toggle}
            className={`oc-icon-btn w-full h-8 mt-1 flex items-center gap-2 text-xs ${collapsed ? 'justify-center' : 'px-3'}`}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <ChevronsRight size={15} />
            ) : (
              <>
                <ChevronsLeft size={15} /> <span>Collapse</span>
              </>
            )}
          </button>
        )}
      </div>
    </aside>
  );
}
