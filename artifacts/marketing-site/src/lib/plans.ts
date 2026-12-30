/**
 * The plans shown on the pricing page, at checkout and in search results.
 * Keep prices and limits equal to DEFAULT_PLANS in the API's lib/plansRepo.js:
 * customers are charged and limited by that table, not by this file.
 */
export type PlanSlug = 'starter' | 'growth' | 'agency';

export interface Plan {
  slug: PlanSlug;
  name: string;
  tagline: string;
  description: string;
  monthlyUsd: number;
  features: string[];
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

export function planBySlug(slug: string): Plan | undefined {
  return PLANS.find((p) => p.slug === slug);
}
