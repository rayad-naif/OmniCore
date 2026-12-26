import { useCallback, useEffect, useState } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'oc-theme';

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

export function resolveTheme(
  pref: ThemePref,
  prefersDark: boolean,
): 'light' | 'dark' {
  if (pref === 'system') return prefersDark ? 'dark' : 'light';
  return pref;
}

function systemDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
  );
}

export function applyTheme(pref: ThemePref, animate = false): 'light' | 'dark' {
  const mode = resolveTheme(pref, systemDark());
  const el = document.documentElement;
  if (animate) {
    el.classList.add('oc-theme-anim');
    window.setTimeout(() => el.classList.remove('oc-theme-anim'), 250);
  }
  el.classList.toggle('dark', mode === 'dark');
  el.style.colorScheme = mode;
  return mode;
}

/** Light / dark / system preference, persisted per browser. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(readThemePref);
  const [mode, setMode] = useState<'light' | 'dark'>(() =>
    resolveTheme(pref, systemDark()),
  );

  useEffect(() => {
    setMode(applyTheme(pref));
    if (pref !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setMode(applyTheme('system', true));
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [pref]);

  const choose = useCallback((next: ThemePref) => {
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable */
    }
    setMode(applyTheme(next, true));
    setPref(next);
  }, []);

  const toggle = useCallback(
    () => choose(mode === 'dark' ? 'light' : 'dark'),
    [choose, mode],
  );
  return { pref, mode, choose, toggle };
}
