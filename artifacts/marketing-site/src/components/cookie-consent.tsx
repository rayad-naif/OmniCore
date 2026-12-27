import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import {
  getConsent,
  initAnalytics,
  setConsent,
  type Consent,
} from '@/lib/analytics';

export function CookieConsent() {
  const [ask, setAsk] = useState(false);

  useEffect(() => {
    initAnalytics();
    setAsk(getConsent() === null);
  }, []);

  if (!ask) return null;

  const choose = (consent: Consent) => {
    setConsent(consent);
    setAsk(false);
  };

  return (
    <div
      role="region"
      aria-label="Cookie choice"
      className="fixed inset-x-4 bottom-24 z-[70] mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:bottom-6"
    >
      <p className="text-sm leading-relaxed text-slate-700">
        We would like to use Google Analytics cookies to see which pages are
        useful. They stay off unless you accept. See our{' '}
        <Link href="/privacy" className="underline hover:text-[#9A7426]">
          Privacy Policy
        </Link>
        .
      </p>
      <div className="mt-4 flex gap-3">
        <button
          type="button"
          onClick={() => choose('granted')}
          className="flex-1 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-900 hover:border-slate-900"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => choose('denied')}
          className="flex-1 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-900 hover:border-slate-900"
        >
          Decline
        </button>
      </div>
    </div>
  );
}
