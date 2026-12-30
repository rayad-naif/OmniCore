// One list of everything OmniCore does, used by the menu, the home page, the
// features page and the footer so they never disagree.

import type { PlanSlug } from './plans';
import type { LucideIcon } from 'lucide-react';
import {
  BarChart3,
  Bot,
  CalendarDays,
  Facebook,
  FileText,
  GraduationCap,
  Inbox,
  Megaphone,
  MessagesSquare,
  PanelsTopLeft,
  PhoneCall,
  ShoppingCart,
  SquareKanban,
  Store,
  Users,
  Workflow,
} from 'lucide-react';

export interface Product {
  id: string;
  name: string;
  icon: LucideIcon;
  /** One line for cards and menus. */
  summary: string;
  /** What it does, for the features page. */
  points: string[];
}

export interface ProductGroup {
  id: string;
  name: string;
  blurb: string;
  products: Product[];
}

export const PRODUCT_GROUPS: ProductGroup[] = [
  {
    id: 'engage',
    name: 'Talk to customers',
    blurb:
      'Every conversation, on every channel, in one inbox your whole team shares.',
    products: [
      {
        id: 'inbox',
        name: 'Omnichannel inbox',
        icon: Inbox,
        summary:
          'Website chat, email, SMS, WhatsApp, Messenger and Instagram in one place.',
        points: [
          'Live chat widget for any website, with visitor pages and typing previews',
          'Email tickets with threading, SLAs and satisfaction surveys',
          'Two-way SMS (Twilio, Vonage, Plivo, Telnyx, MessageBird or a local gateway) and WhatsApp',
          'Facebook Messenger and Instagram DMs, with delivered and read receipts',
          'Assignment, internal notes, canned replies and priorities',
        ],
      },
      {
        id: 'ai',
        name: 'AI assistant',
        icon: Bot,
        summary:
          'Answers common questions instantly and hands over to your team when needed.',
        points: [
          'Trained on your knowledge base and help articles',
          'Hands over to a person with the full conversation',
          'Rewrites replies to sound clear and friendly',
          'An in-app assistant that knows how OmniCore works',
        ],
      },
      {
        id: 'voice',
        name: 'AI call center',
        icon: PhoneCall,
        summary:
          'AI voice agents that answer calls, book appointments and log every call.',
        points: [
          'Inbound and outbound AI voice agents',
          'Call recordings, transcripts and quality scoring',
          'Live call view and call reports',
          'Works with GoHighLevel to look up callers',
        ],
      },
      {
        id: 'team-chat',
        name: 'Team chat',
        icon: MessagesSquare,
        summary:
          'Channels, direct messages and threads for your staff, built in.',
        points: [
          'Public and private channels, direct and group messages',
          'Threads, @mentions, reactions and file sharing',
          'Unread counts, mute and search',
        ],
      },
    ],
  },
  {
    id: 'grow',
    name: 'Win more business',
    blurb:
      'Turn conversations into customers with a CRM, automation and marketing that work together.',
    products: [
      {
        id: 'crm',
        name: 'CRM & pipelines',
        icon: SquareKanban,
        summary: 'Drag-and-drop deal pipelines, tasks and contact tags.',
        points: [
          'Pipelines with stages and win probabilities, in any currency',
          'Deal board with totals, weighted pipeline value and win rate',
          'Tasks with due dates and owners, timeline of every change',
          'Contact tags and search across every customer',
        ],
      },
      {
        id: 'workflows',
        name: 'Workflow automation',
        icon: Workflow,
        summary:
          'When something happens, send messages, tag, create deals and tasks automatically.',
        points: [
          'Triggers: new contact, tag, deal stage, won or lost, message, lead, booking, payment, form',
          'Steps: email, SMS, tags, deals, tasks, team alerts, webhooks, waits and conditions',
          'Templates to start from, test runs and a log of every step',
        ],
      },
      {
        id: 'campaigns',
        name: 'Email & SMS campaigns',
        icon: Megaphone,
        summary:
          'Send personalised campaigns with unsubscribe handling built in.',
        points: [
          'Email campaigns through your own email domain',
          'SMS campaigns through global or local providers',
          'Audiences by brand, activity or import; CSV import',
          'STOP / START handling and a footer that meets anti-spam rules',
        ],
      },
      {
        id: 'sites',
        name: 'Sites & funnels',
        icon: PanelsTopLeft,
        summary:
          'Build websites and step-by-step funnels whose forms feed your CRM.',
        points: [
          '14 blocks: hero, features, pricing, FAQ, video, forms, booking and more',
          'Templates for business sites, lead funnels, events and product sales',
          'Draft, preview and publish; form entries become contacts',
        ],
      },
      {
        id: 'ads',
        name: 'Facebook & Instagram',
        icon: Facebook,
        summary:
          'Lead Ads into your CRM and an Ads Manager view of your campaigns.',
        points: [
          'Facebook Lead Ads become contacts automatically',
          'Spend, reach, clicks and leads per campaign for any date range',
          'Pause, resume or change daily budgets',
        ],
      },
    ],
  },
  {
    id: 'run',
    name: 'Run the business',
    blurb:
      'Bookings, sales, payments and your people, without another subscription.',
    products: [
      {
        id: 'calendars',
        name: 'Calendars & booking',
        icon: CalendarDays,
        summary: 'Booking pages, staff availability and automatic reminders.',
        points: [
          "Public booking pages in your customer's time zone",
          'Round-robin or chosen staff, buffers and working hours',
          'Email and SMS reminders, reschedule and cancel links',
        ],
      },
      {
        id: 'pos',
        name: 'Point of sale & inventory',
        icon: ShoppingCart,
        summary:
          'Checkout, stock and receipts for shops, supermarkets, pharmacies and malls.',
        points: [
          'Barcode checkout, items by weight, variants and discounts',
          'Stock per branch, suppliers, purchase orders and low-stock alerts',
          'Batches and expiry dates for pharmacies, shifts and cash drawers',
          'Digital receipts and sales reports',
        ],
      },
      {
        id: 'payments',
        name: 'Invoices & payments',
        icon: FileText,
        summary:
          'Invoices, payment links and receipts, with online and manual payments.',
        points: [
          'Invoices and quotes with taxes and discounts',
          'Pay links to share by email, WhatsApp or SMS',
          'Online payments and confirmed bank or cash payments',
        ],
      },
      {
        id: 'stores',
        name: 'Online stores',
        icon: Store,
        summary: 'Launch a WooCommerce store, managed from OmniCore.',
        points: [
          'One-click store set-up on your own server',
          'Orders arrive as notifications in the dashboard',
          'AI help writing product content',
        ],
      },
      {
        id: 'communities',
        name: 'Communities & courses',
        icon: GraduationCap,
        summary: 'Member communities with posts, levels and paid courses.',
        points: [
          'Spaces, posts, comments, likes and a leaderboard',
          'Courses with modules, video lessons and progress',
          'Free, approval-only or paid membership',
        ],
      },
      {
        id: 'hr',
        name: 'HR',
        icon: Users,
        summary:
          'Employees, attendance, leave and payroll in the same workspace.',
        points: [
          'Employee records and attendance',
          'Leave requests and approvals',
          'Payroll and expense tracking',
        ],
      },
      {
        id: 'reports',
        name: 'Reports',
        icon: BarChart3,
        summary: 'Satisfaction, conversations, sales and pipeline at a glance.',
        points: [
          'Customer satisfaction scores',
          'Conversation and response reporting',
          'Audit log of who changed what',
        ],
      },
    ],
  },
];

export const ALL_PRODUCTS: Product[] = PRODUCT_GROUPS.flatMap(
  (g) => g.products,
);

/** Channels shown as a strip on the home page. */
export const CHANNELS = [
  'Website chat',
  'Email',
  'SMS',
  'WhatsApp',
  'Messenger',
  'Instagram',
  'Voice',
];

/**
 * What each plan includes, matching the app's per-plan switches: AI (assistant
 * and call center) needs Growth or Agency. Agency also includes invoices &
 * payments, to bill its clients. HR, invoices & payments and online stores are
 * switched on by the platform admin elsewhere, so they're add-ons.
 */
export type Availability = 'included' | 'not' | 'addon';
const AI_ONLY = new Set(['ai', 'voice']);
const ADDONS = new Set(['hr', 'payments', 'stores']);

export function availability(productId: string, plan: PlanSlug): Availability {
  if (productId === 'payments' && plan === 'agency') return 'included';
  if (ADDONS.has(productId)) return 'addon';
  if (AI_ONLY.has(productId)) return plan === 'starter' ? 'not' : 'included';
  return 'included';
}

export function includedTools(plan: PlanSlug) {
  return ALL_PRODUCTS.filter((p) => availability(p.id, plan) === 'included');
}
