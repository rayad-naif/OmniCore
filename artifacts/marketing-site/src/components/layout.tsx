import { Link, useLocation } from 'wouter';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Menu, X } from 'lucide-react';
import { PRODUCT_GROUPS } from '@/lib/products';
import irAtelierLogo from '@assets/WhatsApp_Image_2026-06-29_at_2.10.14_AM_1782740652894.jpeg';

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-[#e9c873] to-[#a87a24] text-[15px] font-extrabold text-[#0b1020] shadow-sm">
        O
      </span>
      <span
        className={`font-serif text-lg font-extrabold tracking-tight ${light ? 'text-white' : 'text-[#0b1020]'}`}
      >
        Omni<span className="text-[#B8892F]">Core</span>
      </span>
    </span>
  );
}

const NAV = [
  { href: '/pricing', label: 'Pricing' },
  { href: '/help', label: 'Help' },
  { href: '/contact', label: 'Contact' },
];

function ProductMenu({ onNavigate }: { onNavigate: () => void }) {
  return (
    <div className="grid gap-8 p-6 md:grid-cols-3">
      {PRODUCT_GROUPS.map((g) => (
        <div key={g.id}>
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
            {g.name}
          </p>
          <ul className="space-y-1">
            {g.products.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/features#${p.id}`}
                  onClick={onNavigate}
                  className="group flex gap-3 rounded-lg p-2 hover:bg-slate-50"
                >
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-amber-50 text-[#9A7426] group-hover:bg-amber-100">
                    <p.icon className="h-4 w-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">
                      {p.name}
                    </span>
                    <span className="block text-xs leading-snug text-slate-500">
                      {p.summary}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [menu, setMenu] = useState(false);
  const [mobile, setMobile] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMenu(false);
    setMobile(false);
  }, [location]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === 'Escape'
          : !ref.current?.contains(e.target as Node)
      )
        setMenu(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [menu]);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background font-sans text-foreground selection:bg-amber-200 selection:text-slate-900">
      <header className="sticky top-0 z-50 w-full border-b border-slate-200/70 bg-white/80 backdrop-blur-xl">
        <div
          className="container mx-auto flex h-16 items-center gap-8 px-4 md:px-8"
          ref={ref}
        >
          <Link href="/" aria-label="OmniCore home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            <button
              type="button"
              aria-expanded={menu}
              aria-haspopup="true"
              onClick={() => setMenu((m) => !m)}
              className={`flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:text-slate-900 ${menu || location === '/features' ? 'text-slate-900' : 'text-slate-600'}`}
            >
              Product{' '}
              <ChevronDown
                className={`h-4 w-4 transition-transform ${menu ? 'rotate-180' : ''}`}
              />
            </button>
            {NAV.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:text-slate-900 ${location === l.href ? 'text-slate-900' : 'text-slate-600'}`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-2 md:flex">
            <a
              href="/dashboard/"
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:text-slate-900"
            >
              Log in
            </a>
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1020] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#1b2440]"
            >
              Start free trial <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <button
            type="button"
            className="ml-auto rounded-lg p-2 md:hidden"
            aria-label={mobile ? 'Close menu' : 'Open menu'}
            aria-expanded={mobile}
            onClick={() => setMobile((m) => !m)}
          >
            {mobile ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          {menu && (
            <div className="absolute inset-x-0 top-16 hidden border-b border-slate-200 bg-white shadow-xl md:block">
              <div className="container mx-auto px-4 md:px-8">
                <ProductMenu onNavigate={() => setMenu(false)} />
                <div className="flex items-center justify-between border-t border-slate-100 px-6 py-4 text-sm">
                  <span className="text-slate-500">
                    One login. One bill. Every tool your business runs on.
                  </span>
                  <Link
                    href="/features"
                    onClick={() => setMenu(false)}
                    className="font-semibold text-[#9A7426] hover:underline"
                  >
                    See all features →
                  </Link>
                </div>
              </div>
            </div>
          )}
        </div>
        {mobile && (
          <div className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-slate-200 bg-white md:hidden">
            <ProductMenu onNavigate={() => setMobile(false)} />
            <div className="space-y-1 border-t border-slate-100 p-4">
              {NAV.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className="block rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {l.label}
                </Link>
              ))}
              <a
                href="/dashboard/"
                className="block rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                Log in
              </a>
              <Link
                href="/pricing"
                className="mt-2 block rounded-lg bg-[#0b1020] px-3 py-2.5 text-center font-semibold text-white"
              >
                Start free trial
              </Link>
            </div>
          </div>
        )}
      </header>
      <main className="w-full flex-1">{children}</main>
      <footer className="bg-[#0b1020] text-slate-300">
        <div className="container mx-auto grid gap-10 px-4 py-16 md:grid-cols-6 md:px-8">
          <div className="md:col-span-2">
            <Logo light />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-400">
              The all-in-one platform for customer conversations, sales,
              marketing and operations. Built by IR Atelier.
            </p>
            <a
              href="/dashboard/"
              className="mt-6 inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/15"
            >
              Log in to your workspace <ArrowRight className="h-4 w-4" />
            </a>
          </div>
          {PRODUCT_GROUPS.map((g) => (
            <div key={g.id}>
              <h3 className="mb-4 font-sans text-sm font-semibold tracking-normal text-white">
                {g.name}
              </h3>
              <ul className="space-y-2.5 text-sm">
                {g.products.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/features#${p.id}`}
                      className="text-slate-400 transition-colors hover:text-white"
                    >
                      {p.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div>
            <h3 className="mb-4 font-sans text-sm font-semibold tracking-normal text-white">
              Company
            </h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <Link
                  href="/pricing"
                  className="text-slate-400 hover:text-white"
                >
                  Pricing
                </Link>
              </li>
              <li>
                <Link href="/help" className="text-slate-400 hover:text-white">
                  Help centre
                </Link>
              </li>
              <li>
                <Link
                  href="/contact"
                  className="text-slate-400 hover:text-white"
                >
                  Contact
                </Link>
              </li>
              <li>
                <Link
                  href="/privacy"
                  className="text-slate-400 hover:text-white"
                >
                  Privacy
                </Link>
              </li>
              <li>
                <Link href="/terms" className="text-slate-400 hover:text-white">
                  Terms
                </Link>
              </li>
              <li>
                <Link
                  href="/refunds"
                  className="text-slate-400 hover:text-white"
                >
                  Refunds
                </Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/10">
          <div className="container mx-auto flex flex-col items-center justify-between gap-4 px-4 py-6 text-sm text-slate-500 md:flex-row md:px-8">
            <p>
              © {new Date().getFullYear()} Atelier OmniCore. All rights
              reserved.
            </p>
            <div className="flex items-center gap-3">
              <span className="text-xs uppercase tracking-widest">
                A production of
              </span>
              <img
                src={irAtelierLogo}
                alt="IR Atelier — Idylle Radieuse"
                className="h-9 w-9 rounded-sm object-contain"
              />
              <span className="font-serif text-sm text-[#e0bd6a]">
                IR Atelier
              </span>
            </div>
          </div>
        </div>
      </footer>
      <a
        href="https://wa.me/923294816780"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat with us on WhatsApp"
        className="fixed bottom-6 left-6 z-[60] flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] shadow-lg shadow-[#25D366]/30 transition-transform hover:scale-110"
      >
        <svg
          viewBox="0 0 24 24"
          width="28"
          height="28"
          fill="#fff"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z" />
        </svg>
      </a>{' '}
    </div>
  );
}
