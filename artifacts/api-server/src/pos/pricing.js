'use strict';

/**
 * pos/pricing.js — pure calculations for the point of sale: cart totals with
 * tax (inclusive or exclusive), line and cart discounts, promotions, cash
 * rounding, change, batch picking (first expiry, first out) and grocery scale
 * barcodes. All money is integer minor units (paisa / cents); quantities may
 * have 3 decimals (kg, litres).
 */

const round = (n) => Math.round(n);
const qty3 = (q) => Math.round(Number(q) * 1000) / 1000;

/**
 * Applies promotions to cart lines. A promotion:
 *   { id, name, kind: 'percent'|'amount'|'buy_x_get_y', value, buy_qty, get_qty,
 *     scope: 'all'|'category'|'product', target_ids: [], min_qty }
 * Lines: { variant_id, product_id, category_id, qty, unit_price }
 * Returns { [lineIndex]: { discount, promo } } — the best promotion per line.
 */
function applyPromotions(lines, promotions = []) {
  const out = {};
  lines.forEach((l, i) => {
    let best = { discount: 0, promo: null };
    const gross = round(l.unit_price * l.qty);
    for (const p of promotions) {
      const ids = p.target_ids || [];
      const hit =
        p.scope === 'all' ||
        (p.scope === 'category' && ids.includes(l.category_id)) ||
        (p.scope === 'product' &&
          (ids.includes(l.product_id) || ids.includes(l.variant_id)));
      if (!hit || l.qty < (Number(p.min_qty) || 0)) continue;
      let d = 0;
      if (p.kind === 'percent')
        d = round((gross * Math.min(100, Number(p.value) || 0)) / 100);
      else if (p.kind === 'amount')
        d = Math.min(gross, round(Number(p.value) * l.qty));
      else if (p.kind === 'buy_x_get_y') {
        const buy = Math.max(1, Number(p.buy_qty) || 1);
        const get = Math.max(1, Number(p.get_qty) || 1);
        const free = Math.floor(Math.floor(l.qty) / (buy + get)) * get;
        d = round(free * l.unit_price);
      }
      if (d > best.discount) best = { discount: Math.min(d, gross), promo: p };
    }
    if (best.discount > 0) out[i] = best;
  });
  return out;
}

/**
 * Cart totals.
 * lines: [{ qty, unit_price, tax_rate, discount (line, minor units), ...}]
 * opts:  { taxInclusive, cartDiscount (minor units), cartDiscountPercent,
 *          promotions, roundingStep (e.g. 100 = nearest 1 rupee) }
 */
function computeCart(rawLines, opts = {}) {
  const promos = applyPromotions(rawLines, opts.promotions || []);
  const lines = rawLines.map((l, i) => {
    const qty = qty3(l.qty);
    const gross = round(Number(l.unit_price) * qty);
    const manual = Math.max(0, Math.min(gross, round(Number(l.discount) || 0)));
    const promo = promos[i]?.discount || 0;
    const discount = Math.min(gross, manual + promo);
    return {
      ...l,
      qty,
      gross,
      discount,
      promo_name: promos[i]?.promo?.name || null,
      net: gross - discount,
      tax_rate: Math.max(0, Math.min(100, Number(l.tax_rate) || 0)),
    };
  });
  const netSum = lines.reduce((a, l) => a + l.net, 0);
  let cartDiscount = Math.max(0, round(Number(opts.cartDiscount) || 0));
  if (opts.cartDiscountPercent)
    cartDiscount += round(
      (netSum * Math.min(100, Number(opts.cartDiscountPercent))) / 100,
    );
  cartDiscount = Math.min(cartDiscount, netSum);

  // Spread the cart discount over lines by value so tax stays correct.
  let left = cartDiscount;
  lines.forEach((l, i) => {
    const share =
      i === lines.length - 1
        ? left
        : netSum
          ? round((cartDiscount * l.net) / netSum)
          : 0;
    l.cart_discount = Math.min(l.net, share);
    left -= l.cart_discount;
    const base = l.net - l.cart_discount;
    if (opts.taxInclusive) {
      l.tax = round(base - base / (1 + l.tax_rate / 100));
      l.total = base;
    } else {
      l.tax = round((base * l.tax_rate) / 100);
      l.total = base + l.tax;
    }
  });
  const subtotal = lines.reduce((a, l) => a + l.gross, 0);
  const discount = lines.reduce((a, l) => a + l.discount + l.cart_discount, 0);
  const tax = lines.reduce((a, l) => a + l.tax, 0);
  const beforeRounding = lines.reduce((a, l) => a + l.total, 0);
  const step = Math.max(0, Math.round(Number(opts.roundingStep) || 0));
  const total =
    step > 1 ? Math.round(beforeRounding / step) * step : beforeRounding;
  return {
    lines,
    subtotal,
    discount,
    tax,
    rounding: total - beforeRounding,
    total,
  };
}

/**
 * Checks tenders against a total. Only cash may exceed what is due (change
 * is given back). Returns { paid, change, due }.
 */
function settle(total, payments = []) {
  let paid = 0;
  let cash = 0;
  for (const p of payments) {
    const a = round(Number(p.amount) || 0);
    if (a <= 0)
      throw Object.assign(new Error('Each payment needs an amount'), {
        status: 400,
      });
    paid += a;
    if (p.method === 'cash') cash += a;
  }
  const over = paid - total;
  if (over > 0 && over > cash)
    throw Object.assign(
      new Error('Only cash can be more than the amount due'),
      { status: 400 },
    );
  return { paid, change: Math.max(0, over), due: Math.max(0, total - paid) };
}

/**
 * Picks batches for a quantity: soonest expiry first, never expired ones.
 * batches: [{ id, expiry_date (YYYY-MM-DD|null), quantity }]
 * Returns [{ batch_id, qty }] or throws when there is not enough unexpired stock.
 */
function allocateBatches(
  batches,
  qty,
  today = new Date().toISOString().slice(0, 10),
) {
  const usable = batches
    .filter(
      (b) =>
        Number(b.quantity) > 0 &&
        (!b.expiry_date || String(b.expiry_date).slice(0, 10) >= today),
    )
    .sort((a, b) =>
      String(a.expiry_date || '9999-12-31').localeCompare(
        String(b.expiry_date || '9999-12-31'),
      ),
    );
  let need = qty3(qty);
  const out = [];
  for (const b of usable) {
    if (need <= 0) break;
    const take = Math.min(need, Number(b.quantity));
    out.push({ batch_id: b.id, qty: qty3(take) });
    need = qty3(need - take);
  }
  if (need > 0) {
    const expired = batches.some(
      (b) =>
        Number(b.quantity) > 0 &&
        b.expiry_date &&
        String(b.expiry_date).slice(0, 10) < today,
    );
    throw Object.assign(
      new Error(
        expired
          ? 'Not enough unexpired stock (some batches have expired)'
          : 'Not enough stock in batches',
      ),
      { status: 409 },
    );
  }
  return out;
}

function ean13Valid(code) {
  if (!/^\d{13}$/.test(code)) return false;
  const d = code.split('').map(Number);
  const sum = d.slice(0, 12).reduce((a, n, i) => a + n * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === d[12];
}

/**
 * Reads a price- or weight-embedded EAN-13 printed by shop scales:
 *   <prefix 2 digits><item code N digits><value 12-2-N digits><check>
 * cfg: { prefixes: ['20'..'29'], itemDigits: 5, mode: 'weight'|'price', decimals: 3 }
 * Returns { itemCode, weight } or { itemCode, price } or null.
 */
function parseScaleBarcode(code, cfg = {}) {
  const c = String(code || '').trim();
  if (!ean13Valid(c)) return null;
  const prefixes = cfg.prefixes || [
    '20',
    '21',
    '22',
    '23',
    '24',
    '25',
    '26',
    '27',
    '28',
    '29',
  ];
  if (!prefixes.includes(c.slice(0, 2))) return null;
  const n = Math.min(7, Math.max(4, Number(cfg.itemDigits) || 5));
  const itemCode = c.slice(2, 2 + n);
  const raw = Number(c.slice(2 + n, 12));
  if (cfg.mode === 'price') return { itemCode, price: raw };
  const decimals = cfg.decimals ?? 3;
  return { itemCode, weight: raw / 10 ** decimals };
}

module.exports = {
  qty3,
  applyPromotions,
  computeCart,
  settle,
  allocateBatches,
  ean13Valid,
  parseScaleBarcode,
};
