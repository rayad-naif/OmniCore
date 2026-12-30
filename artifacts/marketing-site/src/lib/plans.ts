/**
 * The plans shown on the pricing page, at checkout and in search results.
 * Keep prices and limits equal to DEFAULT_PLANS in the API's lib/plansRepo.js:
 * customers are charged and limited by that table, not by this file.
 */
export type PlanSlug = 'starter' | 'growth' | 'agency';

export interface SellablePlan {
  slug: string;
  name: string;
  tagline: string;
  description: string;
  monthlyUsd: number;
  features: string[];
}

export interface Plan extends SellablePlan {
  slug: PlanSlug;
  missing: string[];
  popular: boolean;
}

export const TRIAL_DAYS = 14;

export const PLANS: Plan[] = [
  {
    slug: 'starter',
    name: 'Starter',
    tagline: 'OmniCore Starter',
    description: 'For small teams that want every customer in one inbox.',
    monthlyUsd: 49,
    features: [
      'Up to 3 team members',
      '1 brand',
      '500 conversations / month',
      'Live chat, email, SMS, WhatsApp and social inbox',
      'CRM, booking pages, sites and campaigns',
    ],
    missing: ['AI replies and AI call center', 'Sending from your own email'],
    popular: false,
  },
  {
    slug: 'growth',
    name: 'Growth',
    tagline: 'OmniCore Growth',
    description: 'For growing teams that want AI to answer first.',
    monthlyUsd: 99,
    features: [
      'Unlimited team members',
      'Up to 10 brands',
      '2,000 conversations / month',
      'AI replies trained on your help articles',
      'AI call center (you pay your call provider for minutes)',
      'Sending from your own email (SMTP)',
    ],
    missing: ['Your own brand and client workspaces'],
    popular: true,
  },
  {
    slug: 'agency',
    name: 'Agency',
    tagline: 'OmniCore Agency',
    description: 'For agencies that sell OmniCore under their own brand.',
    monthlyUsd: 297,
    features: [
      'Everything in Growth for your own team',
      '10 client workspaces',
      'Your own domain, name, logo, colors, CSS and JavaScript',
      'Your own plans and services, at your own prices',
      'Client invoices paid through your own payment processor',
      'Client AI replies run on your own AI key',
    ],
    missing: [],
    popular: false,
  },
];

/** Plans for one product. Equal to PRODUCT_PLANS in the API's plansRepo.js. */
export const PRODUCT_PLANS: SellablePlan[] = [
  {
    slug: 'inbox',
    name: 'Inbox',
    tagline: 'OmniCore Inbox',
    description:
      'Website chat, email, SMS, WhatsApp and social messages in one place.',
    monthlyUsd: 29,
    features: ['Up to 3 team members', '1 brand', '500 conversations / month'],
  },
  {
    slug: 'inbox_ai',
    name: 'Inbox with AI',
    tagline: 'OmniCore Inbox with AI',
    description: 'The inbox, with AI that answers from your help articles.',
    monthlyUsd: 59,
    features: [
      'Up to 5 team members',
      '1 brand',
      '1,000 conversations / month',
      'AI replies trained on your help articles',
    ],
  },
  {
    slug: 'crm',
    name: 'CRM & Marketing',
    tagline: 'OmniCore CRM & Marketing',
    description: 'Follow up every lead, from first contact to booking.',
    monthlyUsd: 39,
    features: [
      'Up to 3 team members',
      'Pipelines, tasks and workflows',
      'Email and SMS campaigns through your own accounts',
      'Sites, funnels and booking pages',
      'Facebook and Instagram ads and leads',
    ],
  },
  {
    slug: 'pos',
    name: 'Point of Sale',
    tagline: 'OmniCore Point of Sale',
    description: 'Run the till and the stock room from a browser.',
    monthlyUsd: 29,
    features: [
      'Up to 5 team members',
      'Till with barcode lookup and held sales',
      'Stock, suppliers and purchase orders',
      'Promotions and sales reports',
    ],
  },
  {
    slug: 'communities',
    name: 'Communities & Courses',
    tagline: 'OmniCore Communities & Courses',
    description: 'A home for your members, with courses inside.',
    monthlyUsd: 29,
    features: [
      'Up to 3 team members',
      'Member groups with a feed',
      'Courses and lessons',
    ],
  },
  {
    slug: 'payments',
    name: 'Invoices & Payments',
    tagline: 'OmniCore Invoices & Payments',
    description: 'Send invoices and get paid online.',
    monthlyUsd: 19,
    features: [
      'Up to 3 team members',
      'Invoices with an online payment page',
      'Paid into your own payment account',
    ],
  },
];

export function planBySlug(slug: string): SellablePlan | undefined {
  return [...PLANS, ...PRODUCT_PLANS].find((p) => p.slug === slug);
}
