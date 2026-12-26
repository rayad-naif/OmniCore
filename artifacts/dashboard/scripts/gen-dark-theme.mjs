#!/usr/bin/env node
/**
 * gen-dark-theme.mjs — writes src/theme/dark.generated.css.
 *
 * The dashboard's screens are styled with light-mode Tailwind classes
 * (bg-white, text-slate-800, bg-blue-50 …). Instead of adding a `dark:` twin
 * to thousands of class lists, this script scans the source for every light
 * colour class that is actually used and emits a matching `.dark …` override.
 * Run it after adding new colour classes:  node scripts/gen-dark-theme.mjs
 * (the test `src/theme/darkTheme.test.ts` fails when the file is stale).
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = path.join(root, 'src/theme/dark.generated.css');

// Tailwind hue anchors (500 and lighter shades) used to derive dark tints.
const HUES = {
  red: ['#f87171', '#ef4444', '#fca5a5', '#fecaca', '#fee2e2'],
  orange: ['#fb923c', '#f97316', '#fdba74', '#fed7aa', '#ffedd5'],
  amber: ['#fbbf24', '#f59e0b', '#fcd34d', '#fde68a', '#fef3c7'],
  yellow: ['#facc15', '#eab308', '#fde047', '#fef08a', '#fef9c3'],
  lime: ['#a3e635', '#84cc16', '#bef264', '#d9f99d', '#ecfccb'],
  green: ['#4ade80', '#22c55e', '#86efac', '#bbf7d0', '#dcfce7'],
  emerald: ['#34d399', '#10b981', '#6ee7b7', '#a7f3d0', '#d1fae5'],
  teal: ['#2dd4bf', '#14b8a6', '#5eead4', '#99f6e4', '#ccfbf1'],
  cyan: ['#22d3ee', '#06b6d4', '#67e8f9', '#a5f3fc', '#cffafe'],
  sky: ['#38bdf8', '#0ea5e9', '#7dd3fc', '#bae6fd', '#e0f2fe'],
  blue: ['#60a5fa', '#3b82f6', '#93c5fd', '#bfdbfe', '#dbeafe'],
  indigo: ['#818cf8', '#6366f1', '#a5b4fc', '#c7d2fe', '#e0e7ff'],
  violet: ['#a78bfa', '#8b5cf6', '#c4b5fd', '#ddd6fe', '#ede9fe'],
  purple: ['#c084fc', '#a855f7', '#d8b4fe', '#e9d5ff', '#f3e8ff'],
  fuchsia: ['#e879f9', '#d946ef', '#f0abfc', '#f5d0fe', '#fae8ff'],
  pink: ['#f472b6', '#ec4899', '#f9a8d4', '#fbcfe8', '#fce7f3'],
  rose: ['#fb7185', '#f43f5e', '#fda4af', '#fecdd3', '#ffe4e6'],
};

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${+a.toFixed(3)})`;
};

// Neutral (slate/gray/zinc/neutral) mapping in dark mode, by property.
const NEUTRAL = {
  bg: {
    50: 'var(--oc-subtle)',
    100: 'var(--oc-muted)',
    200: 'var(--oc-border-strong)',
    300: '#33415a',
    400: '#475569',
    500: '#64748b',
  },
  text: {
    300: '#4b5a72',
    400: '#6b7a91',
    500: '#94a3b8',
    600: '#a9b6c8',
    700: '#cbd5e1',
    800: '#e2e8f0',
    900: '#f1f5f9',
    950: '#f8fafc',
  },
  border: {
    50: 'var(--oc-border)',
    100: 'var(--oc-border)',
    200: 'var(--oc-border)',
    300: 'var(--oc-border-strong)',
    400: '#475569',
  },
};
const NEUTRALS = new Set(['slate', 'gray', 'zinc', 'neutral', 'stone']);

const PROPS = {
  bg: ['background-color'],
  text: ['color'],
  border: ['border-color'],
  'border-t': ['border-top-color'],
  'border-b': ['border-bottom-color'],
  'border-l': ['border-left-color'],
  'border-r': ['border-right-color'],
  divide: ['border-color'],
  ring: ['--tw-ring-color'],
  placeholder: ['color'],
  from: ['--tw-gradient-from'],
  via: ['--tw-gradient-via'],
  to: ['--tw-gradient-to'],
  fill: ['fill'],
  stroke: ['stroke'],
  outline: ['outline-color'],
};
const KIND = (p) =>
  p === 'text' || p === 'placeholder' || p === 'fill' || p === 'stroke'
    ? 'text'
    : p.startsWith('border') ||
        p === 'divide' ||
        p === 'ring' ||
        p === 'outline'
      ? 'border'
      : 'bg';

function darkColor(prop, family, shade, alpha) {
  const kind = KIND(prop);
  const a = alpha == null ? 1 : alpha / 100;
  if (family === 'white') {
    if (kind !== 'bg') return null; // text-white sits on coloured buttons: keep it
    return alpha == null
      ? 'var(--oc-surface)'
      : `color-mix(in srgb, var(--oc-surface) ${alpha}%, transparent)`;
  }
  if (family === 'black') return null;
  if (NEUTRALS.has(family)) {
    const v = NEUTRAL[kind][shade];
    if (!v) return null;
    return alpha == null
      ? v
      : `color-mix(in srgb, ${v} ${alpha}%, transparent)`;
  }
  const h = HUES[family];
  if (!h) return null;
  const [c400, c500, c300, c200, c100] = h;
  if (kind === 'text') {
    const m = { 600: c400, 700: c300, 800: c200, 900: c100, 950: c100 }[shade];
    return m ? (alpha == null ? m : rgba(m, a)) : null;
  }
  if (kind === 'border') {
    const m = { 50: 0.14, 100: 0.18, 200: 0.28, 300: 0.4 }[shade];
    return m ? rgba(c500, m * a) : null;
  }
  const m = { 50: 0.1, 100: 0.16, 200: 0.24, 300: 0.34 }[shade];
  if (m) return rgba(c500, m * a);
  if (shade === 950 || shade === 900) return rgba(c500, 0.18 * a);
  return null;
}

const VARIANTS = {
  hover: ':hover',
  focus: ':focus',
  'focus-visible': ':focus-visible',
  'focus-within': ':focus-within',
  active: ':active',
  disabled: ':disabled',
  placeholder: '::placeholder',
};
const SCREENS = {
  sm: '40rem',
  md: '48rem',
  lg: '64rem',
  xl: '80rem',
  '2xl': '96rem',
};

const esc = (cls) => cls.replace(/([^a-zA-Z0-9_-])/g, '\\$1');

const RE =
  /(?<![\w-])((?:[a-z0-9-]+:)*)(bg|text|border(?:-[tblr])?|divide|ring|placeholder|from|via|to|fill|stroke|outline)-(white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-(50|100|200|300|400|500|600|700|800|900|950))?(?:\/(\d{1,3}))?(?![\w/-])/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|jsx|ts|js)$/.test(name) && !/\.test\./.test(name))
      out.push(p);
  }
  return out;
}

export function generate() {
  const classes = new Set();
  for (const f of walk(path.join(root, 'src'))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(RE)) classes.add(m[0]);
  }
  const rules = [];
  for (const cls of [...classes].sort()) {
    const m = new RegExp(RE.source).exec(cls);
    const [, variantStr, prop, family, shadeStr, alphaStr] = m;
    const variants = variantStr ? variantStr.slice(0, -1).split(':') : [];
    if (variants.includes('dark')) continue;
    const shade = shadeStr ? +shadeStr : null;
    if (shade == null && family !== 'white' && family !== 'black') continue;
    const color = darkColor(prop, family, shade, alphaStr ? +alphaStr : null);
    if (!color) continue;
    let pseudo = '';
    let media = null;
    let group = '';
    let ok = true;
    for (const v of variants) {
      if (VARIANTS[v]) pseudo += VARIANTS[v];
      else if (SCREENS[v]) media = SCREENS[v];
      else if (v === 'group-hover') group = '.group:hover ';
      else if (v === 'last' || v === 'first')
        pseudo += v === 'last' ? ':last-child' : ':first-child';
      else ok = false;
    }
    if (!ok) continue;
    const decl = PROPS[prop].map((p) => `${p}:${color}`).join(';');
    let sel;
    if (prop === 'divide')
      sel = `.dark ${group}.${esc(cls)}${pseudo} > :not(:last-child)`;
    else if (prop === 'placeholder')
      sel = `.dark ${group}.${esc(cls)}::placeholder`;
    else sel = `.dark ${group}.${esc(cls)}${pseudo}`;
    const rule = `${sel}{${decl}}`;
    rules.push(media ? `@media (width >= ${media}){${rule}}` : rule);
  }
  return `/* Generated by scripts/gen-dark-theme.mjs — do not edit by hand. */\n${rules.join('\n')}\n`;
}

/** True when the committed file matches what the source needs. */
export function isFresh() {
  try {
    return readFileSync(OUT, 'utf8') === generate();
  } catch {
    return false;
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const css = generate();
  writeFileSync(OUT, css);
  console.log(
    `wrote ${path.relative(root, OUT)} (${css.split('\n').length - 2} rules)`,
  );
}
