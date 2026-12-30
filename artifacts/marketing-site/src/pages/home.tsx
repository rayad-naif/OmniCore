import { Link } from 'wouter';
import {
  ArrowRight,
  BadgeCheck,
  Bot,
  CalendarCheck,
  Check,
  ClipboardList,
  GraduationCap,
  HeartPulse,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  PanelsTopLeft,
  ScrollText,
  Shield,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Store,
  Trophy,
  Users,
  Workflow,
  Zap,
} from 'lucide-react';
import { CHANNELS, PRODUCT_GROUPS } from '@/lib/products';

// ─── Decorative product mock-ups (aria-hidden) ─────────────────────────────────
function InboxMock() {
  const rows = [
    {
      name: 'Ayesha Khan',
      text: 'Is the red dress in stock in size M?',
      ch: 'WhatsApp',
      dot: 'bg-emerald-500',
      active: true,
    },
    {
      name: 'Bilal Traders',
      text: 'Can you send the invoice again?',
      ch: 'Email',
      dot: 'bg-sky-500',
    },
    {
      name: '@sana.styles',
      text: 'Price of the blue bag?',
      ch: 'Instagram',
      dot: 'bg-pink-500',
    },
    {
      name: '+92 300 1234567',
      text: 'Booking for Saturday please',
      ch: 'SMS',
      dot: 'bg-slate-400',
    },
  ];
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded-2xl border border-white/10 bg-[#0f1629] shadow-2xl shadow-black/50"
    >
      <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-3">
        <span className="h-2.5 w-2.5 rounded-full bg-red-400/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
        <span className="ml-3 rounded-md bg-white/5 px-3 py-1 text-[11px] text-slate-400">
          app.omnicore · Inbox
        </span>
      </div>
      <div className="grid grid-cols-[150px_1fr] sm:grid-cols-[210px_1fr]">
        <div className="border-r border-white/10 p-2">
          {rows.map((r) => (
            <div
              key={r.name}
              className={`mb-1 rounded-lg p-2.5 ${r.active ? 'bg-white/10' : ''}`}
            >
              <div className="flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${r.dot}`} />
                <p className="truncate text-[12px] font-semibold text-white">
                  {r.name}
                </p>
              </div>
              <p className="truncate text-[11px] text-slate-400">{r.text}</p>
              <p className="mt-0.5 text-[10px] text-slate-500">{r.ch}</p>
            </div>
          ))}
        </div>
        <div className="flex min-h-[290px] flex-col p-4">
          <p className="mb-3 text-[12px] font-semibold text-white">
            Ayesha Khan{' '}
            <span className="font-normal text-slate-500">
              · WhatsApp · reply freely for 23h
            </span>
          </p>
          <div className="mb-2 max-w-[80%] rounded-2xl rounded-tl-sm bg-white/10 px-3 py-2 text-[12px] text-slate-200">
            Is the red dress in stock in size M?
          </div>
          <div className="mb-2 ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-[#B8892F] px-3 py-2 text-[12px] text-white">
            <span className="mb-1 flex items-center gap-1 text-[10px] font-semibold opacity-80">
              <Bot className="h-3 w-3" /> AI suggested
            </span>
            Yes! Size M is in stock. Shall I reserve one for you?
          </div>
          <p className="ml-auto text-[10px] text-slate-500">✓✓ Read</p>
          <div className="mt-auto flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[11px] text-slate-500">
            Write a reply…{' '}
            <span className="ml-auto rounded-md bg-white/10 px-2 py-0.5 text-slate-300">
              Send
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function FloatCard({
  icon: Icon,
  title,
  text,
  className,
}: {
  icon: typeof Zap;
  title: string;
  text: string;
  className: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`absolute hidden items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-xl xl:flex ${className}`}
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-50 text-[#9A7426]">
        <Icon className="h-4 w-4" />
      </span>
      <span>
        <span className="block text-[12px] font-semibold text-slate-900">
          {title}
        </span>
        <span className="block text-[11px] text-slate-500">{text}</span>
      </span>
    </div>
  );
}

function PipelineMock() {
  const cols = [
    {
      name: 'New lead',
      cards: [
        ['Zara Salon', 'PKR 60,000'],
        ['Nadia Events', 'PKR 300,000'],
      ],
    },
    { name: 'Proposal sent', cards: [['Sana Boutique', 'PKR 95,000']] },
    { name: 'Negotiation', cards: [['Hassan Foods', 'PKR 420,000']] },
  ];
  return (
    <div
      aria-hidden="true"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl"
    >
      <div className="mb-3 flex gap-4 text-[11px] text-slate-500">
        <span>
          Open pipeline <b className="text-slate-900">PKR 875,000</b>
        </span>
        <span>
          Win rate <b className="text-slate-900">64%</b>
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {cols.map((c) => (
          <div key={c.name} className="rounded-xl bg-slate-50 p-2">
            <p className="mb-2 text-[11px] font-semibold text-slate-700">
              {c.name}
            </p>
            {c.cards.map(([n, v]) => (
              <div
                key={n}
                className="mb-2 rounded-lg border border-slate-200 bg-white p-2"
              >
                <p className="text-[11px] font-medium text-slate-900">{n}</p>
                <p className="text-[11px] font-semibold text-slate-600">{v}</p>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
        <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#7a5b1c]">
          <Workflow className="h-3.5 w-3.5" /> Workflow: “Deal won → thank you”
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-700">
          {[
            'Deal won',
            'Tag “customer”',
            'Send email',
            'Wait 7 days',
            'Check-in SMS',
          ].map((s, i) => (
            <span key={s} className="flex items-center gap-1.5">
              <span
                className={`rounded-md px-2 py-1 ${i === 0 ? 'bg-[#0b1020] text-white' : 'bg-white ring-1 ring-slate-200'}`}
              >
                {s}
              </span>
              {i < 4 && <ArrowRight className="h-3 w-3 text-slate-400" />}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function FunnelMock() {
  return (
    <div aria-hidden="true" className="grid gap-3 sm:grid-cols-[1.2fr_1fr]">
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="border-b border-slate-100 px-4 py-2 text-[10px] text-slate-400">
          /s/noor-skin-clinic
        </div>
        <div className="p-5 text-center">
          <p className="text-[15px] font-extrabold text-slate-900">
            Glowing skin, expert care
          </p>
          <p className="mx-auto mt-1 max-w-[220px] text-[11px] text-slate-500">
            Book a free consultation with our dermatologists.
          </p>
          <div className="mx-auto mt-3 max-w-[220px] space-y-1.5 text-left">
            <div className="rounded-md border border-slate-200 px-2 py-1.5 text-[10px] text-slate-400">
              Your name
            </div>
            <div className="rounded-md border border-slate-200 px-2 py-1.5 text-[10px] text-slate-400">
              Email
            </div>
            <div className="rounded-md bg-teal-700 py-1.5 text-center text-[11px] font-semibold text-white">
              Get my consultation
            </div>
          </div>
        </div>
      </div>
      <div className="space-y-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
            <Mail className="h-3.5 w-3.5 text-[#9A7426]" /> Campaign sent
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            “Winter offer” · email + SMS
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full w-4/5 rounded-full bg-[#B8892F]" />
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
            <Users className="h-3.5 w-3.5 text-[#9A7426]" /> New contact
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            From “Free consultation” form · tagged <b>lead</b>
          </p>
        </div>
      </div>
    </div>
  );
}

function OpsMock() {
  return (
    <div aria-hidden="true" className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
        <p className="mb-2 text-[11px] font-semibold text-slate-900">
          Point of sale
        </p>
        {[
          ['Panadol 500mg × 2', 'PKR 120'],
          ['Rice 5 kg', 'PKR 1,850'],
          ['Shampoo 400ml', 'PKR 690'],
        ].map(([a, b]) => (
          <div
            key={a}
            className="flex justify-between border-b border-slate-100 py-1.5 text-[11px]"
          >
            <span className="text-slate-700">{a}</span>
            <span className="font-medium text-slate-900">{b}</span>
          </div>
        ))}
        <div className="mt-2 flex justify-between text-[12px] font-bold text-slate-900">
          <span>Total</span>
          <span>PKR 2,660</span>
        </div>
        <div className="mt-2 rounded-md bg-[#0b1020] py-1.5 text-center text-[11px] font-semibold text-white">
          Pay · Cash / Card / Wallet
        </div>
      </div>
      <div className="space-y-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
            <CalendarCheck className="h-3.5 w-3.5 text-[#9A7426]" /> Booking
            confirmed
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Sat 10:30 · Facial consultation · reminder sent
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
            <BadgeCheck className="h-3.5 w-3.5 text-emerald-600" /> Invoice paid
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            INV-1042 · PKR 45,000 · receipt emailed
          </p>
        </div>
      </div>
    </div>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────────
function Showcase({
  eyebrow,
  title,
  text,
  points,
  cta,
  children,
  flip = false,
}: {
  eyebrow: string;
  title: string;
  text: string;
  points: string[];
  cta: { href: string; label: string };
  children: React.ReactNode;
  flip?: boolean;
}) {
  return (
    <div
      className={`grid items-center gap-12 lg:grid-cols-2 ${flip ? 'lg:[&>*:first-child]:order-2' : ''}`}
    >
      <div>
        <p className="text-sm font-semibold text-[#9A7426]">{eyebrow}</p>
        <h3 className="mt-2 text-3xl font-extrabold text-slate-900 md:text-4xl">
          {title}
        </h3>
        <p className="mt-4 text-lg leading-relaxed text-slate-600">{text}</p>
        <ul className="mt-6 space-y-3">
          {points.map((p) => (
            <li key={p} className="flex gap-3 text-slate-700">
              <Check className="mt-0.5 h-5 w-5 shrink-0 text-[#B8892F]" />
              {p}
            </li>
          ))}
        </ul>
        <Link
          href={cta.href}
          className="mt-8 inline-flex items-center gap-1.5 font-semibold text-[#9A7426] hover:underline"
        >
          {cta.label} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      <div>{children}</div>
    </div>
  );
}

const INDUSTRIES = [
  {
    icon: ShoppingBag,
    name: 'Retail, supermarkets & malls',
    text: 'POS with barcodes and weights, stock per branch, WhatsApp orders and loyalty campaigns.',
  },
  {
    icon: HeartPulse,
    name: 'Clinics, pharmacies & salons',
    text: 'Online booking with reminders, batches and expiry dates, and follow-ups after every visit.',
  },
  {
    icon: Store,
    name: 'E-commerce brands',
    text: 'Instagram and WhatsApp sales in one inbox, Lead Ads into your CRM, online stores and pay links.',
  },
  {
    icon: Sparkles,
    name: 'Agencies & consultants',
    text: 'Sell OmniCore under your own brand and domain, with a separate workspace for each client.',
  },
  {
    icon: GraduationCap,
    name: 'Coaches & educators',
    text: 'Paid communities and courses, event funnels, booking pages and email sequences.',
  },
  {
    icon: ClipboardList,
    name: 'Service businesses',
    text: 'An AI call center that books jobs, quotes and invoices, and a team chat for the crew.',
  },
];

const TRUST = [
  {
    icon: Lock,
    title: 'Secrets encrypted',
    text: 'API keys, tokens and passwords for your connected services are encrypted at rest and never shown again.',
  },
  {
    icon: KeyRound,
    title: 'Permissions per person',
    text: 'Choose what each team member can see and change, area by area: inbox, CRM, marketing, settings and more.',
  },
  {
    icon: Shield,
    title: 'Workspaces kept apart',
    text: 'Every request is checked against your workspace, so customers, deals and messages never cross between businesses.',
  },
  {
    icon: ScrollText,
    title: 'Audit log',
    text: 'See who changed what, and when, across your workspace.',
  },
];

const FAQ = [
  {
    q: 'Do I need all of it?',
    a: 'No. Most tools come with every plan and you use only what you need: many teams start with the inbox and add the CRM, workflows and site builder later. AI features start on the Growth plan, and HR, invoices & payments and online stores are add-ons.',
  },
  {
    q: 'Which channels can customers reach us on?',
    a: 'Website live chat, email, SMS, WhatsApp, Facebook Messenger and Instagram, all in one shared inbox. The AI call center can answer phone calls too.',
  },
  {
    q: 'Does it work with local SMS providers and currencies?',
    a: 'Yes. Besides Twilio, Vonage, Plivo, Telnyx and MessageBird, you can connect any local SMS gateway by its web address, and pipelines, POS and invoices work in PKR and many other currencies.',
  },
  {
    q: 'Can I move from GoHighLevel or another tool?',
    a: 'OmniCore covers the same ground as most all-in-one marketing platforms: inbox, CRM, pipelines, workflows, funnels, campaigns, calendars and payments. You can import contacts by CSV and connect GoHighLevel while you switch.',
  },
  {
    q: 'Is there a free trial?',
    a: 'Yes, every plan starts with a 14-day free trial, and you can cancel any time. See the pricing page for details.',
  },
];

export default function Home() {
  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden bg-[#0b1020] text-white">
        <div className="oc-grid-bg absolute inset-0" />
        <div className="oc-glow absolute inset-0" />
        <div className="container relative mx-auto px-4 pb-20 pt-16 md:px-8 md:pb-28 md:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <Link
              href="/features"
              className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-slate-300 hover:bg-white/10"
            >
              <span className="rounded-full bg-[#B8892F] px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                New
              </span>
              CRM, workflows and a site builder are here{' '}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <h1 className="mt-6 text-4xl font-extrabold leading-[1.05] md:text-6xl lg:text-7xl">
              Your whole business,{' '}
              <span className="oc-gold-text">in one place.</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-slate-300 md:text-xl">
              Conversations on every channel, a CRM that closes deals,
              automations that follow up for you, and the tools to sell, book
              and get paid. One login, one bill.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/pricing"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#e2bf6c] to-[#b8892f] px-6 py-3.5 font-semibold text-[#0b1020] shadow-lg shadow-amber-900/30 transition hover:brightness-105"
              >
                Start your 14-day free trial <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/contact"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 px-6 py-3.5 font-semibold text-white hover:bg-white/5"
              >
                Book a demo
              </Link>
            </div>
            <p className="mt-4 text-sm text-slate-400">
              Cancel any time. Set up in minutes.
            </p>
          </div>
          <div className="relative mx-auto mt-16 max-w-4xl">
            <InboxMock />
            <FloatCard
              icon={Trophy}
              title="Deal won · PKR 420,000"
              text="Hassan Foods moved to Won"
              className="-left-40 top-20"
            />
            <FloatCard
              icon={Workflow}
              title="Workflow ran"
              text="Tagged lead · task for tomorrow"
              className="-right-40 top-8"
            />
            <FloatCard
              icon={CalendarCheck}
              title="New booking"
              text="Sat 10:30 · reminder scheduled"
              className="-right-36 bottom-12"
            />
          </div>
        </div>
      </section>

      {/* Channels */}
      <section className="border-b border-slate-200 bg-white">
        <div className="container mx-auto flex flex-col items-center gap-4 px-4 py-8 md:flex-row md:px-8">
          <p className="shrink-0 text-sm font-semibold text-slate-500">
            Every channel in one inbox
          </p>
          <div className="flex flex-wrap justify-center gap-2 md:justify-start">
            {CHANNELS.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-700"
              >
                {c === 'SMS' ? (
                  <Smartphone className="h-3.5 w-3.5" />
                ) : (
                  <MessageCircle className="h-3.5 w-3.5" />
                )}
                {c}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Product grid */}
      <section className="py-20 md:py-28">
        <div className="container mx-auto px-4 md:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-[#9A7426]">
              One platform instead of ten subscriptions
            </p>
            <h2 className="mt-2 text-3xl font-extrabold text-slate-900 md:text-5xl">
              Everything your team uses, finally working together
            </h2>
            <p className="mt-4 text-lg text-slate-600">
              A message becomes a contact, a contact becomes a deal, a deal
              triggers a follow-up, and the invoice is one click away.
            </p>
          </div>
          <div className="mt-16 space-y-14">
            {PRODUCT_GROUPS.map((g) => (
              <div key={g.id}>
                <div className="mb-5 flex flex-col gap-1 md:flex-row md:items-end md:justify-between">
                  <h3 className="text-xl font-bold text-slate-900">{g.name}</h3>
                  <p className="text-sm text-slate-500">{g.blurb}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {g.products.map((p) => (
                    <Link
                      key={p.id}
                      href={`/features#${p.id}`}
                      className="group rounded-2xl border border-slate-200 bg-white p-5 transition hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-lg"
                    >
                      <span className="grid h-10 w-10 place-items-center rounded-xl bg-amber-50 text-[#9A7426] transition group-hover:bg-[#0b1020] group-hover:text-[#e0bd6a]">
                        <p.icon className="h-5 w-5" />
                      </span>
                      <p className="mt-4 font-semibold text-slate-900">
                        {p.name}
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-slate-500">
                        {p.summary}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Showcases */}
      <section className="bg-slate-50 py-20 md:py-28">
        <div className="container mx-auto space-y-24 px-4 md:px-8">
          <Showcase
            eyebrow="Inbox + AI"
            title="Answer every customer, wherever they message you"
            text="WhatsApp, Instagram, Messenger, SMS, email and website chat land in one shared inbox. The AI handles the routine questions, and your team takes over with the full history."
            points={[
              'AI replies trained on your own answers',
              'Delivered and read receipts on every reply',
              'Assign, add notes and use canned replies',
            ]}
            cta={{ href: '/features#inbox', label: 'Explore the inbox' }}
          >
            <div className="rounded-3xl bg-[#0b1020] p-4 md:p-6">
              <InboxMock />
            </div>
          </Showcase>
          <Showcase
            flip
            eyebrow="CRM + workflows"
            title="Never let a lead go cold again"
            text="Track every deal on a drag-and-drop board, and let workflows send the follow-ups, create the tasks and move deals forward while you get on with the work."
            points={[
              'Pipelines with weighted value and win rate',
              '14 triggers and 12 kinds of steps, waits and conditions',
              'Templates to start in one click',
            ]}
            cta={{
              href: '/features#workflows',
              label: 'See how automation works',
            }}
          >
            <PipelineMock />
          </Showcase>
          <Showcase
            eyebrow="Sites, funnels + campaigns"
            title="Bring in new customers, then keep them coming back"
            text="Launch a website or a step-by-step funnel in minutes. Every form entry becomes a tagged contact that can start a workflow, and email and SMS campaigns keep them engaged."
            points={[
              'Templates for websites, lead funnels, events and sales',
              'Fast, secure pages with no scripts to slow them down',
              'Campaigns with unsubscribe handling built in',
            ]}
            cta={{ href: '/features#sites', label: 'Explore sites & funnels' }}
          >
            <FunnelMock />
          </Showcase>
          <Showcase
            flip
            eyebrow="Bookings, sales + payments"
            title="Run the shop floor and the front desk too"
            text="Take bookings with automatic reminders, ring up sales at the counter with live stock, and send invoices and pay links that customers can pay in seconds."
            points={[
              'POS for shops, supermarkets, pharmacies and malls',
              "Booking pages in each customer's time zone",
              'Invoices, quotes and pay links',
            ]}
            cta={{ href: '/features#pos', label: 'Explore operations tools' }}
          >
            <OpsMock />
          </Showcase>
        </div>
      </section>

      {/* Industries */}
      <section className="py-20 md:py-28">
        <div className="container mx-auto px-4 md:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-[#9A7426]">
              Built for how you work
            </p>
            <h2 className="mt-2 text-3xl font-extrabold text-slate-900 md:text-5xl">
              Made for businesses like yours
            </h2>
          </div>
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {INDUSTRIES.map((i) => (
              <div
                key={i.name}
                className="rounded-2xl border border-slate-200 bg-white p-6"
              >
                <i.icon className="h-6 w-6 text-[#B8892F]" />
                <p className="mt-4 text-lg font-semibold text-slate-900">
                  {i.name}
                </p>
                <p className="mt-2 leading-relaxed text-slate-600">{i.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Trust */}
      <section className="bg-[#0b1020] py-20 text-white md:py-24">
        <div className="container mx-auto px-4 md:px-8">
          <div className="grid gap-12 lg:grid-cols-[1fr_2fr]">
            <div>
              <p className="text-sm font-semibold text-[#e0bd6a]">Security</p>
              <h2 className="mt-2 text-3xl font-extrabold md:text-4xl">
                Your customers trust you. We take that seriously.
              </h2>
              <p className="mt-4 text-slate-400">
                Security is built into every part of OmniCore, from the inbox to
                the public pages your customers visit.
              </p>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              {TRUST.map((t) => (
                <div
                  key={t.title}
                  className="rounded-2xl border border-white/10 bg-white/[0.03] p-6"
                >
                  <t.icon className="h-5 w-5 text-[#e0bd6a]" />
                  <p className="mt-3 font-semibold">{t.title}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                    {t.text}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-20 md:py-28">
        <div className="container mx-auto max-w-3xl px-4 md:px-8">
          <h2 className="text-center text-3xl font-extrabold text-slate-900 md:text-4xl">
            Questions, answered
          </h2>
          <div className="mt-10 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
            {FAQ.map((f) => (
              <details
                key={f.q}
                className="group p-5 [&_summary::-webkit-details-marker]:hidden"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-slate-900">
                  {f.q}
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-500 transition group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 leading-relaxed text-slate-600">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-4 pb-20 md:px-8 md:pb-28">
        <div className="container relative mx-auto overflow-hidden rounded-3xl bg-[#0b1020] px-6 py-16 text-center text-white md:px-16">
          <div className="oc-glow absolute inset-0" />
          <div className="relative">
            <PanelsTopLeft className="mx-auto h-8 w-8 text-[#e0bd6a]" />
            <h2 className="mx-auto mt-4 max-w-2xl text-3xl font-extrabold md:text-5xl">
              Replace the patchwork. Run it all from OmniCore.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-slate-300">
              Start free for 14 days. Bring your team, connect your channels and
              see everything in one place.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/pricing"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#e2bf6c] to-[#b8892f] px-6 py-3.5 font-semibold text-[#0b1020] hover:brightness-105"
              >
                Start free trial <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/contact"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 px-6 py-3.5 font-semibold hover:bg-white/5"
              >
                Talk to us
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
