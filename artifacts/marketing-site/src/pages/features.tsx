import { Link } from 'wouter';
import { useEffect } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { PRODUCT_GROUPS } from '@/lib/products';

export default function Features() {
  // Links like /features#crm arrive before the page renders; scroll once it has.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, []);

  return (
    <div>
      <section className="relative overflow-hidden bg-[#0b1020] text-white">
        <div className="oc-grid-bg absolute inset-0" />
        <div className="oc-glow absolute inset-0" />
        <div className="container relative mx-auto px-4 py-20 text-center md:px-8 md:py-24">
          <p className="text-sm font-semibold text-[#e0bd6a]">Features</p>
          <h1 className="mx-auto mt-3 max-w-3xl text-4xl font-extrabold leading-tight md:text-6xl">
            Sixteen tools. <span className="oc-gold-text">One workspace.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-300">
            Everything below shares the same contacts, the same team and the
            same permissions, so nothing needs copying between apps.
          </p>
        </div>
      </section>

      <nav
        aria-label="Feature areas"
        className="sticky top-16 z-30 border-b border-slate-200 bg-white/90 backdrop-blur"
      >
        <div className="container mx-auto flex gap-2 overflow-x-auto px-4 py-3 md:px-8">
          {PRODUCT_GROUPS.map((g) => (
            <a
              key={g.id}
              href={`#${g.id}`}
              className="shrink-0 rounded-full border border-slate-200 px-4 py-1.5 text-sm font-medium text-slate-700 hover:border-amber-300 hover:text-slate-900"
            >
              {g.name}
            </a>
          ))}
        </div>
      </nav>

      {PRODUCT_GROUPS.map((g, gi) => (
        <section
          key={g.id}
          id={g.id}
          className={`scroll-mt-32 py-20 ${gi % 2 ? 'bg-slate-50' : ''}`}
        >
          <div className="container mx-auto px-4 md:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#9A7426]">
                {String(gi + 1).padStart(2, '0')}
              </p>
              <h2 className="mt-1 text-3xl font-extrabold text-slate-900 md:text-4xl">
                {g.name}
              </h2>
              <p className="mt-3 text-lg text-slate-600">{g.blurb}</p>
            </div>
            <div className="mt-12 grid gap-6 lg:grid-cols-2">
              {g.products.map((p) => (
                <article
                  key={p.id}
                  id={p.id}
                  className="scroll-mt-36 rounded-2xl border border-slate-200 bg-white p-7"
                >
                  <div className="flex items-start gap-4">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0b1020] text-[#e0bd6a]">
                      <p.icon className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-xl font-bold text-slate-900">
                        {p.name}
                      </h3>
                      <p className="mt-1 text-slate-600">{p.summary}</p>
                    </div>
                  </div>
                  <ul className="mt-6 space-y-2.5">
                    {p.points.map((pt) => (
                      <li
                        key={pt}
                        className="flex gap-2.5 text-[15px] text-slate-700"
                      >
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#B8892F]" />
                        {pt}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>
      ))}

      <section className="px-4 pb-20 pt-4 md:px-8">
        <div className="container relative mx-auto overflow-hidden rounded-3xl bg-[#0b1020] px-6 py-14 text-center text-white md:px-16">
          <div className="oc-glow absolute inset-0" />
          <div className="relative">
            <h2 className="text-3xl font-extrabold md:text-4xl">
              See it with your own business
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-slate-300">
              Start a 14-day free trial, or book a walkthrough and we’ll set it
              up with you.
            </p>
            <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/pricing"
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#e2bf6c] to-[#b8892f] px-6 py-3 font-semibold text-[#0b1020]"
              >
                Start free trial <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/contact"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 px-6 py-3 font-semibold hover:bg-white/5"
              >
                Book a demo
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
