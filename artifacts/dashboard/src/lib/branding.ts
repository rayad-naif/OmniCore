import { useSyncExternalStore } from 'react';

/**
 * White-label branding for the dashboard. Loaded from /api/branding (resolved
 * by the request host, i.e. the agency's custom domain) before first render.
 * Applies title, favicon, brand colour (by re-pointing Tailwind's sky palette
 * CSS variables) and the agency's custom CSS. The agency's JavaScript runs only
 * on its own domain and only after sign-in, so it never sees a password typed
 * into the sign-in form.
 */
export interface Branding {
  appName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  accentColor: string;
  loginTitle: string | null;
  loginSubtitle: string | null;
  supportEmail: string | null;
  supportUrl: string | null;
  customCss: string;
  hidePoweredBy: boolean;
  emailFromName?: string | null;
  customLinks?: { label: string; url: string; openIn: 'embed' | 'tab' }[];
  agencyId: string | null;
  /** Version of the agency's script, only set on its own domain. */
  customJs?: string | null;
}

export const DEFAULT_BRANDING: Branding = {
  appName: 'OmniCore',
  logoUrl: null,
  faviconUrl: null,
  primaryColor: '#0284c7',
  accentColor: '#C9A450',
  loginTitle: null,
  loginSubtitle: null,
  supportEmail: null,
  supportUrl: null,
  customCss: '',
  hidePoweredBy: false,
  agencyId: null,
};

let current: Branding = DEFAULT_BRANDING;
const listeners = new Set<() => void>();

/** CSS that maps Tailwind's sky-* scale onto the brand colour. */
export function paletteCss(hex: string): string {
  const mix = (pct: number, to: 'white' | 'black') =>
    `color-mix(in oklab, ${hex} ${pct}%, ${to})`;
  return `:root{
  --color-sky-50:${mix(8, 'white')};--color-sky-100:${mix(14, 'white')};--color-sky-200:${mix(28, 'white')};
  --color-sky-300:${mix(48, 'white')};--color-sky-400:${mix(72, 'white')};--color-sky-500:${mix(88, 'white')};
  --color-sky-600:${hex};--color-sky-700:${mix(85, 'black')};--color-sky-800:${mix(70, 'black')};--color-sky-900:${mix(55, 'black')};
}`;
}

function styleTag(id: string, css: string) {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = css;
}

export function applyBranding(b: Branding) {
  current = b;
  document.title = b.appName;
  if (b.faviconUrl) {
    document
      .querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')
      .forEach((l) => (l.href = b.faviconUrl!));
  }
  if (
    b.primaryColor &&
    b.primaryColor.toLowerCase() !== DEFAULT_BRANDING.primaryColor
  ) {
    styleTag('omni-brand-palette', paletteCss(b.primaryColor));
  }
  if (b.agencyId) {
    document
      .querySelector<HTMLLinkElement>('link[rel="manifest"]')
      ?.setAttribute('href', '/api/branding/manifest.webmanifest');
    document
      .querySelector('meta[name="apple-mobile-web-app-title"]')
      ?.setAttribute('content', b.appName);
  }
  if (b.customCss) styleTag('omni-brand-custom', b.customCss);
  listeners.forEach((l) => l());
}

export async function loadBranding(timeoutMs = 1500): Promise<Branding> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const r = await fetch(
      `/api/branding?host=${encodeURIComponent(window.location.hostname)}`,
      { signal: ctrl.signal },
    );
    clearTimeout(t);
    if (!r.ok) return DEFAULT_BRANDING;
    const b = { ...DEFAULT_BRANDING, ...(await r.json()) } as Branding;
    applyBranding(b);
    return b;
  } catch {
    return DEFAULT_BRANDING;
  }
}

/** After sign-in: apply the user's agency brand (if any) even on the platform domain. */
export async function loadBrandingForUser(
  authFetch: (url: string, opts?: RequestInit) => Promise<Response>,
) {
  try {
    const r = await authFetch('/api/branding/me');
    if (!r.ok) return;
    const b = (await r.json()) as Partial<Branding>;
    if (b.agencyId && b.agencyId !== current.agencyId)
      applyBranding({ ...DEFAULT_BRANDING, ...b } as Branding);
  } catch {
    /* keep host branding */
  }
}

let customJsLoaded = false;

/** Runs the agency's script once. Call only when someone is signed in. */
export function loadCustomJs() {
  if (!current.customJs || customJsLoaded) return;
  customJsLoaded = true;
  const el = document.createElement('script');
  el.src = `/api/branding/custom.js?v=${encodeURIComponent(current.customJs)}`;
  el.async = true;
  document.body.appendChild(el);
}

/** After sign-out: start again without the agency's script on the page. */
export function dropCustomJs() {
  if (customJsLoaded) window.location.reload();
}

/** Platform analytics stay off agency domains. */
export function loadAnalytics(id = 'G-TBWE07TBFY') {
  if (current.agencyId) return;
  const w = window as unknown as { dataLayer: unknown[] };
  w.dataLayer = w.dataLayer || [];
  function gtag(..._args: unknown[]) {
    // gtag.js only understands the arguments object, not an array.
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer.push(arguments);
  }
  gtag('js', new Date());
  gtag('config', id);
  const el = document.createElement('script');
  el.async = true;
  el.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
  document.head.appendChild(el);
}

export function getBranding(): Branding {
  return current;
}

export function useBranding(): Branding {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => current,
  );
}
