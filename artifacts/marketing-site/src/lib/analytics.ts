// Google Analytics, loaded only after the visitor accepts analytics cookies.
// The choice is kept in localStorage; the Privacy Policy describes it.

const MEASUREMENT_ID = 'G-TBWE07TBFY';
const CONSENT_KEY = 'omnicore_analytics_consent';

export type Consent = 'granted' | 'denied';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function getConsent(): Consent | null {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return 'denied'; // storage blocked: we could not remember a yes
  }
}

function load(): void {
  if (window.gtag) return;
  window.dataLayer = window.dataLayer || [];
  // gtag.js expects the `arguments` object itself on the data layer.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', MEASUREMENT_ID);
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  document.head.appendChild(script);
}

/** Starts analytics on page load when the visitor agreed earlier. */
export function initAnalytics(): void {
  if (getConsent() === 'granted') load();
}

export function setConsent(consent: Consent): void {
  try {
    localStorage.setItem(CONSENT_KEY, consent);
  } catch {
    /* storage blocked: applies to this page only */
  }
  if (consent === 'granted') load();
}

/** Records a conversion step. Does nothing without consent. */
export function track(event: string, params?: Record<string, unknown>): void {
  if (typeof window !== 'undefined') window.gtag?.('event', event, params);
}
