import type { ReactNode } from 'react';
import {
  MessageSquare,
  Tag,
  Users,
  Zap,
  BarChart2,
  PhoneCall,
  Briefcase,
  Receipt,
  Store,
  Brain,
  Mail,
  Building2,
  CreditCard,
  Plug,
  Settings,
  ScrollText,
  Building,
  Shield,
  Megaphone,
  CalendarDays,
  ShoppingCart,
  GraduationCap,
  MessagesSquare,
  Smartphone,
  Facebook,
  BarChart3,
  SquareKanban,
  Workflow,
  PanelsTopLeft,
} from 'lucide-react';
import type { Section } from '../../lib/dashboardTypes';

export interface NavItem {
  key: Section;
  label: string;
  icon: ReactNode;
  /** Permission feature checked with can(feature, 'read'). */
  feature?: string;
  /** Products that open this page (lib/modules.js in the API); none = all. */
  modules?: string[];
  superAdminOnly?: boolean;
  adminOnly?: boolean;
  agencyOnly?: boolean;
  /** Words that also find this page in the search palette. */
  keywords?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const I = 16;
export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'engage',
    label: 'Engage',
    items: [
      {
        key: 'conversations',
        modules: ['inbox'],
        label: 'Inbox',
        icon: <MessageSquare size={I} />,
        feature: 'inbox',
        keywords: 'conversations chat email messages',
      },
      {
        key: 'team_chat',
        label: 'Team Chat',
        icon: <MessagesSquare size={I} />,
        keywords:
          'internal chat channels direct messages staff colleagues slack',
      },
      {
        key: 'calendars',
        modules: ['crm'],
        label: 'Calendars',
        icon: <CalendarDays size={I} />,
        feature: 'calendars',
        keywords:
          'appointments bookings meetings schedule booking page availability',
      },
      {
        key: 'tickets',
        modules: ['inbox'],
        label: 'Tickets',
        icon: <Tag size={I} />,
        feature: 'inbox',
        keywords: 'support helpdesk',
      },
      {
        key: 'contacts',
        label: 'Contacts',
        icon: <Users size={I} />,
        feature: 'contacts',
        keywords: 'crm customers people leads',
      },
      {
        key: 'crm',
        modules: ['crm'],
        label: 'CRM',
        icon: <SquareKanban size={I} />,
        feature: 'crm',
        keywords:
          'pipeline opportunities deals sales kanban tasks follow up tags',
      },
      {
        key: 'voice',
        modules: ['voice'],
        label: 'AI Call Center',
        icon: <PhoneCall size={I} />,
        feature: 'inbox',
        keywords: 'phone calls voice agents receptionist',
      },
      {
        key: 'canned_responses',
        modules: ['inbox'],
        label: 'Canned Responses',
        icon: <Zap size={I} />,
        feature: 'inbox',
        keywords: 'snippets macros templates',
      },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    items: [
      {
        key: 'campaigns',
        modules: ['crm'],
        label: 'Campaigns',
        icon: <Megaphone size={I} />,
        feature: 'marketing',
        keywords: 'email sms marketing newsletter broadcast bulk text twilio',
      },
      {
        key: 'workflows',
        modules: ['crm'],
        label: 'Workflows',
        icon: <Workflow size={I} />,
        feature: 'automation',
        keywords: 'automation triggers actions follow up sequence drip zap',
      },
      {
        key: 'sites',
        modules: ['crm'],
        label: 'Sites & Funnels',
        icon: <PanelsTopLeft size={I} />,
        feature: 'sites',
        keywords: 'website landing page funnel builder forms opt-in',
      },
      {
        key: 'ads',
        modules: ['crm'],
        label: 'Ads Manager',
        icon: <BarChart3 size={I} />,
        feature: 'marketing',
        keywords: 'facebook instagram meta ads campaigns budget spend leads',
      },
      {
        key: 'communities',
        modules: ['communities'],
        label: 'Communities & Courses',
        icon: <GraduationCap size={I} />,
        feature: 'communities',
        keywords:
          'community group members forum feed classroom course lessons academy membership skool kajabi leaderboard',
      },
    ],
  },
  {
    id: 'commerce',
    label: 'Commerce',
    items: [
      {
        key: 'pos',
        modules: ['pos'],
        label: 'Point of Sale',
        icon: <ShoppingCart size={I} />,
        feature: 'pos',
        keywords:
          'pos till cashier checkout inventory stock barcode supermarket grocery pharmacy mall retail purchase orders suppliers',
      },
      {
        key: 'stores',
        modules: ['stores'],
        label: 'Online Stores',
        icon: <Store size={I} />,
        keywords: 'woocommerce shop orders products',
      },
      {
        key: 'payments',
        modules: ['payments'],
        label: 'Invoices & Payments',
        icon: <Receipt size={I} />,
        keywords: 'invoice billing stripe paypal cod',
      },
    ],
  },
  {
    id: 'people',
    label: 'People',
    items: [
      {
        key: 'hr',
        modules: ['hr'],
        label: 'HR',
        icon: <Briefcase size={I} />,
        keywords: 'hrms employees payroll attendance leave',
      },
      {
        key: 'team',
        label: 'Team',
        icon: <Users size={I} />,
        feature: 'team',
        keywords: 'agents users roles permissions',
      },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    items: [
      {
        key: 'csat',
        modules: ['inbox'],
        label: 'CSAT',
        icon: <BarChart2 size={I} />,
        feature: 'analytics',
        keywords: 'reports analytics satisfaction ratings',
      },
      {
        key: 'audit',
        label: 'Audit Log',
        icon: <ScrollText size={I} />,
        adminOnly: true,
        keywords: 'activity history security',
      },
    ],
  },
  {
    id: 'configure',
    label: 'Configure',
    items: [
      {
        key: 'ai_training',
        modules: ['inbox', 'voice'],
        label: 'AI Training',
        icon: <Brain size={I} />,
        feature: 'knowledge_base',
        keywords: 'knowledge base bot faq',
      },
      {
        key: 'smtp',
        label: 'Email / SMTP',
        icon: <Mail size={I} />,
        feature: 'settings',
        keywords: 'mail imap smtp sending',
      },
      {
        key: 'meta',
        modules: ['inbox', 'crm'],
        label: 'Facebook & Instagram',
        icon: <Facebook size={I} />,
        feature: 'settings',
        keywords: 'meta messenger instagram dm lead ads pages connect',
      },
      {
        key: 'phone_channels',
        modules: ['inbox', 'crm'],
        label: 'SMS & WhatsApp',
        icon: <Smartphone size={I} />,
        feature: 'settings',
        keywords:
          'text messages whatsapp cloud api twilio meta numbers webhook',
      },
      {
        key: 'brands',
        label: 'Brands',
        icon: <Building2 size={I} />,
        feature: 'brands',
        keywords: 'widget websites',
      },
      {
        key: 'integrations',
        label: 'Integrations',
        icon: <Plug size={I} />,
        feature: 'settings',
        keywords: 'gohighlevel slack webhooks api keys marketplace',
      },
      {
        key: 'billing',
        label: 'Billing',
        icon: <CreditCard size={I} />,
        feature: 'billing',
        keywords: 'plan subscription paddle',
      },
      {
        key: 'settings',
        label: 'Settings',
        icon: <Settings size={I} />,
        feature: 'settings',
        keywords: 'preferences workspace',
      },
    ],
  },
  {
    id: 'admin',
    label: 'Admin',
    items: [
      {
        key: 'agency',
        label: 'Agency',
        icon: <Building size={I} />,
        agencyOnly: true,
        keywords: 'white label clients sub-accounts',
      },
      {
        key: 'superadmin',
        label: 'Super Admin',
        icon: <Shield size={I} />,
        superAdminOnly: true,
        keywords: 'platform tenants plans',
      },
    ],
  },
];

export interface NavAccess {
  can: (feature: string, level?: string) => boolean;
  isSuperAdmin?: boolean;
  isAdmin?: boolean;
  isAgencyMember?: boolean;
  /** Products in the workspace's plan; null = all of them. */
  modules?: string[] | null;
}

/** Whether the workspace's plan opens this page. */
export function inPlan(item: NavItem, modules?: string[] | null): boolean {
  return (
    !item.modules || !modules || item.modules.some((m) => modules.includes(m))
  );
}

export function isVisible(item: NavItem, a: NavAccess): boolean {
  if (!inPlan(item, a.modules)) return false;
  if (item.superAdminOnly) return !!a.isSuperAdmin;
  if (item.agencyOnly) return !!a.isAgencyMember;
  if (item.adminOnly) return !!(a.isAdmin || a.isSuperAdmin);
  if (item.feature) return a.can(item.feature, 'read');
  return true;
}

export function visibleGroups(a: NavAccess): NavGroup[] {
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => isVisible(i, a)),
  })).filter((g) => g.items.length);
}

export function findNavItem(key: Section): NavItem | undefined {
  for (const g of NAV_GROUPS)
    for (const i of g.items) if (i.key === key) return i;
  return undefined;
}

/** Case-insensitive match on label, group and keywords; every word must hit. */
export function searchNav(groups: NavGroup[], query: string): NavItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = groups.flatMap((g) =>
    g.items.map((i) => ({
      i,
      hay: `${i.label} ${g.label} ${i.keywords ?? ''}`.toLowerCase(),
    })),
  );
  if (!words.length) return all.map((x) => x.i);
  return all
    .filter((x) => words.every((w) => x.hay.includes(w)))
    .map((x) => x.i);
}
