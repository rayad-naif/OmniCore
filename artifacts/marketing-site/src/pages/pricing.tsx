import { Link } from 'wouter';
import { ArrowRight, Check, Info, X } from 'lucide-react';

const TRIAL_DAYS = 14;

const plans = [
  {
    slug: 'starter',
    name: 'Starter',
    tagline: 'OmniCore Starter',
    description: 'Perfect for small teams getting started with modern support.',
    monthlyUsd: 29,
    billing: 'per workspace / month, billed monthly',
    trialNote: `${TRIAL_DAYS}-day free trial, then $29/month. Cancel anytime.`,
    features: [
      'Up to 3 agents',
      '1 brand / inbox',
      'Live Chat Widget',
      'Email Integration (1 inbox)',
      'Basic Reporting',
      '7-day conversation history',
      '500 conversations / month',
    ],
    missing: [
      'AI Bot Deflection',
      'Multi-brand Workspace',
      'Custom Branding',
      'API Access',
      'SMTP / Custom Email Domain',
    ],
    cta: `Start ${TRIAL_DAYS}-Day Free Trial`,
    popular: false,
  },
  {
    slug: 'growth',
    name: 'Growth',
    tagline: 'OmniCore Growth',
    description: 'For scaling teams that need AI and powerful automations.',
    monthlyUsd: 79,
    billing: 'per workspace / month, billed monthly',
    trialNote: `${TRIAL_DAYS}-day free trial, then $79/month. Cancel anytime.`,
    features: [
      'Unlimited agents',
      'Up to 10 brands',
      'Live Chat Widget',
      { label: 'Email Integration (multiple inboxes per brand)', soon: true },
      'AI Bot Deflection (10k msgs/mo)',
      'Advanced Reporting',
      'Unlimited conversation history',
      '10,000 conversations / month',
      { label: 'Custom Branding', soon: true },
      'SMTP / Custom Email Domain',
    ],
    missing: ['Multi-tenant Workspace', 'Dedicated Success Manager'],
    cta: `Start ${TRIAL_DAYS}-Day Free Trial`,
    popular: true,
  },
  {
    slug: 'enterprise',
    name: 'Enterprise',
    tagline: 'OmniCore Enterprise',
    description:
      'Multi-tenant architecture and robust controls for large orgs.',
    monthlyUsd: null,
    billing: 'custom contract, billed annually',
    trialNote: null,
    features: [
      'Everything in Growth',
      { label: 'Multi-tenant Workspace', soon: true },
      'Unlimited AI Bot limits',
      { label: 'API Access & Webhooks', soon: true },
      { label: 'SSO & Advanced RBAC', soon: true },
      'Dedicated Success Manager',
      'Custom Contract & SLA',
    ],
    missing: [],
    cta: 'Contact Sales',
    popular: false,
  },
];

const PRICING_FAQ = [
  {
    q: 'What happens after the 14-day trial?',
    a: 'Your card is charged the full monthly rate for your chosen plan on day 15. You can cancel before then with no charge.',
  },
  {
    q: 'Can I switch plans?',
    a: 'Yes — upgrade or downgrade at any time from the Billing section of your dashboard. Changes take effect at the next billing cycle.',
  },
  {
    q: 'Are there any setup fees?',
    a: 'No setup fees, no hidden fees. You pay only the monthly rate shown on this page.',
  },
  {
    q: 'What currencies do you accept?',
    a: 'All prices are in USD. Your bank or card provider may apply conversion fees if your account is in a different currency.',
  },
  {
    q: 'Do you offer refunds?',
    a: 'Yes — new subscribers can request a full refund within 30 days. See our Refund Policy for full details.',
  },
  {
    q: 'How do taxes work?',
    a: 'Applicable taxes are calculated based on your billing address and shown clearly before you confirm payment at checkout.',
  },
];

export default function Pricing() {
  return (
    <div className="w-full">
      <section className="relative overflow-hidden bg-[#0b1020] pb-44 text-white">
        <div className="oc-grid-bg absolute inset-0" />
        <div className="oc-glow absolute inset-0" />
        <div className="container relative mx-auto px-4 pt-20 text-center md:px-8">
          <p className="text-sm font-semibold text-[#e0bd6a]">Pricing</p>
          <h1 className="mx-auto mt-3 max-w-3xl text-4xl font-extrabold leading-tight md:text-6xl">
            Simple pricing. <span className="oc-gold-text">No surprises.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-300">
            No hidden fees. No surprise charges. All prices are in USD. Each
            plan includes a {TRIAL_DAYS}-day free trial — your card is charged
            only after the trial ends at the full monthly rate shown below.
          </p>
          <div className="mx-auto mt-6 flex max-w-xl items-start gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-left text-sm text-slate-300">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#e0bd6a]" />
            <span>
              Taxes may apply and will be calculated at checkout based on your
              billing address.
            </span>
          </div>
        </div>
      </section>

      <section className="relative -mt-32 pb-16">
        <div className="container mx-auto grid max-w-6xl gap-6 px-4 md:grid-cols-3 md:px-8">
          {plans.map((plan) => (
            <div
              key={plan.slug}
              className={`relative flex flex-col rounded-3xl border bg-white p-8 ${plan.popular ? 'border-[#B8892F] shadow-2xl shadow-amber-900/10 ring-1 ring-[#B8892F]' : 'border-slate-200 shadow-lg shadow-slate-900/5'}`}
            >
              {plan.popular && (
                <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-[#0b1020] px-3 py-1 text-xs font-bold uppercase tracking-wider text-[#e0bd6a]">
                  Most popular
                </span>
              )}
              <p className="text-xs font-semibold uppercase tracking-wider text-[#9A7426]">
                {plan.tagline}
              </p>
              <h2 className="mt-1 text-2xl font-extrabold text-slate-900">
                {plan.name}
              </h2>
              <p className="mt-2 min-h-[40px] text-sm text-slate-500">
                {plan.description}
              </p>
              <div className="mt-6">
                {plan.monthlyUsd !== null ? (
                  <>
                    <p className="flex items-baseline gap-1">
                      <span className="font-serif text-5xl font-extrabold text-slate-900">
                        ${plan.monthlyUsd}
                      </span>
                      <span className="text-slate-500">/mo</span>
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {plan.billing}
                    </p>
                    {plan.trialNote && (
                      <p className="mt-1 text-xs italic text-slate-500">
                        {plan.trialNote}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="font-serif text-5xl font-extrabold text-slate-900">
                      Custom
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {plan.billing}
                    </p>
                  </>
                )}
              </div>
              <Link
                href={
                  plan.slug !== 'enterprise'
                    ? `/checkout?plan=${plan.slug}`
                    : '/contact'
                }
                className={`mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition ${plan.popular ? 'bg-gradient-to-b from-[#e2bf6c] to-[#b8892f] text-[#0b1020] hover:brightness-105' : 'border border-slate-300 text-slate-900 hover:border-slate-900'}`}
              >
                {plan.cta} <ArrowRight className="h-4 w-4" />
              </Link>
              <ul className="mt-8 flex-1 space-y-3 border-t border-slate-100 pt-6">
                {plan.features.map((feature) => {
                  const label =
                    typeof feature === 'string' ? feature : feature.label;
                  const soon = typeof feature !== 'string' && feature.soon;
                  return (
                    <li
                      key={label}
                      className="flex items-start gap-3 text-sm text-slate-700"
                    >
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#B8892F]" />
                      <span>
                        {label}
                        {soon && (
                          <span className="ml-2 inline-block rounded-full bg-amber-50 px-2 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wider text-[#9A7426]">
                            Soon
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
                {plan.missing.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-3 text-sm text-slate-400"
                  >
                    <X className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mx-auto mt-10 max-w-2xl px-4 text-center text-xs text-slate-500">
          All plans automatically renew monthly at the rate shown above until
          cancelled. You may cancel at any time before the trial ends and will
          not be charged. Taxes may apply and will be calculated at checkout. By
          subscribing you agree to our{' '}
          <Link href="/terms" className="underline hover:text-[#9A7426]">
            Terms of Service
          </Link>
          ,{' '}
          <Link href="/privacy" className="underline hover:text-[#9A7426]">
            Privacy Policy
          </Link>
          , and{' '}
          <Link href="/refunds" className="underline hover:text-[#9A7426]">
            Refund Policy
          </Link>
          .
        </p>
      </section>

      <section className="border-t border-slate-200 bg-slate-50 py-20">
        <div className="container mx-auto max-w-4xl px-4 md:px-8">
          <h2 className="text-center text-3xl font-extrabold text-slate-900">
            Common questions
          </h2>
          <div className="mt-10 grid gap-5 md:grid-cols-2">
            {PRICING_FAQ.map(({ q, a }) => (
              <div
                key={q}
                className="rounded-2xl border border-slate-200 bg-white p-6"
              >
                <p className="font-semibold text-slate-900">{q}</p>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {a}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-20 md:px-8">
        <div className="container relative mx-auto max-w-4xl overflow-hidden rounded-3xl bg-[#0b1020] px-6 py-14 text-center text-white md:px-16">
          <div className="oc-glow absolute inset-0" />
          <div className="relative">
            <h2 className="text-3xl font-extrabold">Need a custom setup?</h2>
            <p className="mx-auto mt-3 max-w-xl text-slate-300">
              Our Enterprise plan is tailored for large organisations with
              complex multi-tenant requirements. Custom pricing, custom SLA,
              dedicated support.
            </p>
            <Link
              href="/contact"
              className="mt-7 inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#e2bf6c] to-[#b8892f] px-6 py-3 font-semibold text-[#0b1020]"
            >
              Talk to sales <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
