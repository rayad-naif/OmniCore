'use strict';

/** communities/util.js — pure helpers: levels, video embeds, slugs, tokens. */

const crypto = require('node:crypto');

/** Points needed for each level (level 1 starts at 0). */
const LEVEL_POINTS = [0, 5, 20, 65, 155, 515, 2015, 8015, 33015];
const DEFAULT_LEVEL_NAMES = [
  'Newcomer',
  'Member',
  'Regular',
  'Contributor',
  'Expert',
  'Leader',
  'Champion',
  'Legend',
  'Icon',
];

function levelFor(points) {
  let level = 1;
  for (let i = 0; i < LEVEL_POINTS.length; i++)
    if (points >= LEVEL_POINTS[i]) level = i + 1;
  const next = LEVEL_POINTS[level] ?? null;
  return { level, next_at: next, to_next: next === null ? 0 : next - points };
}

/**
 * Turns a video link into an embeddable player URL, only for known hosts.
 * Returns { kind: 'iframe'|'video', src } or null.
 */
function videoEmbed(url) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const id = (s) => (/^[\w-]{6,64}$/.test(s || '') ? s : null);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v =
      id(u.searchParams.get('v')) ||
      id(u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1]);
    return v
      ? { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${v}` }
      : null;
  }
  if (host === 'youtu.be') {
    const v = id(u.pathname.slice(1));
    return v
      ? { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${v}` }
      : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = u.pathname.match(/(\d{6,12})/)?.[1];
    return v
      ? { kind: 'iframe', src: `https://player.vimeo.com/video/${v}` }
      : null;
  }
  if (host === 'loom.com') {
    const v = id(u.pathname.match(/^\/(?:share|embed)\/([\w-]+)/)?.[1]);
    return v
      ? { kind: 'iframe', src: `https://www.loom.com/embed/${v}` }
      : null;
  }
  if (/\.(mp4|webm)$/i.test(u.pathname))
    return { kind: 'video', src: u.toString() };
  return null;
}

function slugify(s) {
  return (
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'community'
  );
}

const newToken = () => crypto.randomBytes(24).toString('base64url');
const hashToken = (t) =>
  crypto.createHash('sha256').update(String(t)).digest('hex');

/** Plain text only: trims and caps length (the portal renders it with textContent). */
const text = (v, max) =>
  String(v ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);

module.exports = {
  LEVEL_POINTS,
  DEFAULT_LEVEL_NAMES,
  levelFor,
  videoEmbed,
  slugify,
  newToken,
  hashToken,
  text,
};
