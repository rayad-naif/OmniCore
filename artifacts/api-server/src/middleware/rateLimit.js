'use strict';

/**
 * rateLimit.js
 * Small in-memory fixed-window limiter for public endpoints (sign-in, signup,
 * password reset, checkout, contact form). Counts are per API process.
 *
 * Behind a CDN or proxy several visitors can share one IP address, so keep
 * IP-only limits generous and add a more specific key (e.g. email) for tight ones.
 */

const MAX_KEYS = 10_000;

const clientIp = (req) => req.ip || 'unknown';

/** Key for sign-in style endpoints: address plus the submitted email. */
const ipAndEmail = (req) =>
  `${clientIp(req)}|${String(req.body?.email || '')
    .trim()
    .toLowerCase()}`;

/**
 * @param {object} opts
 * @param {number} opts.limit         requests allowed per window
 * @param {number} opts.windowMs      window length
 * @param {(req) => string} [opts.key]
 * @param {boolean} [opts.failuresOnly] count only 4xx/5xx responses
 */
function rateLimit({ limit, windowMs, key = clientIp, failuresOnly = false }) {
  const hits = new Map();

  const add = (k) => {
    const now = Date.now();
    const entry = hits.get(k);
    if (entry && entry.reset > now) entry.count += 1;
    else hits.set(k, { count: 1, reset: now + windowMs });
    if (hits.size > MAX_KEYS) {
      for (const [hk, v] of hits) if (v.reset <= now) hits.delete(hk);
    }
  };

  return function rateLimitGuard(req, res, next) {
    const k = key(req);
    const now = Date.now();
    const entry = hits.get(k);
    if (entry && entry.reset > now && entry.count >= limit) {
      res.setHeader(
        'Retry-After',
        String(Math.ceil((entry.reset - now) / 1000)),
      );
      return res
        .status(429)
        .json({ error: 'Too many attempts. Please try again later.' });
    }
    if (failuresOnly) {
      res.on('finish', () => {
        if (res.statusCode >= 400) add(k);
      });
    } else {
      add(k);
    }
    return next();
  };
}

module.exports = { rateLimit, clientIp, ipAndEmail };
