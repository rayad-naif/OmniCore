'use strict';

/** pos/receipt.js — the digital receipt page (80 mm thermal style, readable on phones). */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const ZERO_DECIMAL = ['jpy', 'krw', 'vnd', 'clp', 'ugx', 'xaf', 'xof'];
function fmt(minor, currency) {
  const d = ZERO_DECIMAL.includes(String(currency).toLowerCase()) ? 0 : 2;
  const n = Number(minor || 0) / 10 ** d;
  try {
    return new Intl.NumberFormat('en-PK', {
      style: 'currency',
      currency: String(currency || 'pkr').toUpperCase(),
    }).format(n);
  } catch {
    return `${n.toFixed(d)} ${String(currency).toUpperCase()}`;
  }
}
const qty = (q) =>
  Number(q) % 1 ? Number(q).toFixed(3).replace(/0+$/, '') : String(Number(q));
const METHOD = {
  cash: 'Cash',
  card: 'Card',
  wallet: 'Mobile wallet',
  bank: 'Bank transfer',
  gift_card: 'Gift card',
  online: 'Paid online',
  store_credit: 'Store credit',
};

function receiptHtml(s) {
  const cur = s.currency;
  const lines = (s.lines || [])
    .map(
      (
        l,
      ) => `<tr><td colspan="2">${esc(l.name)}${l.promo_name ? `<div class="m">${esc(l.promo_name)}</div>` : ''}${
        (l.serials || []).length
          ? `<div class="m">S/N: ${esc(l.serials.join(', '))}</div>`
          : ''
      }</td></tr>
      <tr><td class="m">${qty(l.qty)} × ${fmt(l.unit_price, cur)}${Number(l.discount) ? ` − ${fmt(l.discount, cur)}` : ''}</td><td class="r">${fmt(l.total, cur)}</td></tr>`,
    )
    .join('');
  const pays = (s.payments || [])
    .map(
      (p) =>
        `<tr><td>${esc(METHOD[p.method] || p.method)}${p.reference ? ` <span class="m">${esc(p.reference)}</span>` : ''}</td><td class="r">${fmt(p.amount, cur)}</td></tr>`,
    )
    .join('');
  const refunds = (s.returns || [])
    .map(
      (r) =>
        `<tr><td>Refund (${esc(METHOD[r.refund_method] || r.refund_method)})</td><td class="r">−${fmt(r.amount, cur)}</td></tr>`,
    )
    .join('');
  const when = new Date(s.completed_at || s.created_at).toLocaleString(
    'en-GB',
    { dateStyle: 'medium', timeStyle: 'short' },
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Receipt ${esc(s.number)}</title>
<style>
body{margin:0;background:#f1f5f9;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;color:#111}
.p{max-width:320px;margin:16px auto;background:#fff;padding:16px 14px;border-radius:6px}
h1{font-size:16px;text-align:center;margin:0}.c{text-align:center}.m{color:#555;font-size:12px}
table{width:100%;border-collapse:collapse}td{padding:1px 0;vertical-align:top}.r{text-align:right;white-space:nowrap;padding-left:8px}
hr{border:0;border-top:1px dashed #999;margin:8px 0}.t td{font-weight:bold;font-size:15px}
@media print{body{background:#fff}.p{margin:0;max-width:none;border-radius:0}}
</style></head><body><div class="p">
<h1>${esc(s.outlet_name)}</h1>
${s.receipt_header ? `<div class="c m">${esc(s.receipt_header)}</div>` : ''}
${s.outlet_address ? `<div class="c m">${esc(s.outlet_address)}</div>` : ''}
${s.outlet_phone ? `<div class="c m">${esc(s.outlet_phone)}</div>` : ''}
${s.tax_number ? `<div class="c m">Tax no: ${esc(s.tax_number)}</div>` : ''}
<hr><table><tr><td>Receipt</td><td class="r">${esc(s.number)}</td></tr><tr><td>Date</td><td class="r">${esc(when)}</td></tr>
${s.customer_name ? `<tr><td>Customer</td><td class="r">${esc(s.customer_name)}</td></tr>` : ''}
${s.status === 'awaiting_payment' ? '<tr><td colspan="2"><b>Waiting for payment</b></td></tr>' : ''}
</table><hr><table>${lines}</table><hr><table>
<tr><td>Subtotal</td><td class="r">${fmt(s.subtotal, cur)}</td></tr>
${Number(s.discount_total) ? `<tr><td>Discount</td><td class="r">−${fmt(s.discount_total, cur)}</td></tr>` : ''}
<tr><td>Tax${s.tax_inclusive ? ' (included)' : ''}</td><td class="r">${fmt(s.tax_total, cur)}</td></tr>
${Number(s.rounding) ? `<tr><td>Rounding</td><td class="r">${fmt(s.rounding, cur)}</td></tr>` : ''}
<tr class="t"><td>Total</td><td class="r">${fmt(s.total, cur)}</td></tr></table><hr>
<table>${pays}${Number(s.change_due) ? `<tr><td>Change</td><td class="r">${fmt(s.change_due, cur)}</td></tr>` : ''}${refunds}</table>
${s.prescription ? `<hr><div class="m">Prescription: ${esc(s.prescription.patient)} · Dr ${esc(s.prescription.doctor)}${s.prescription.number ? ` · ${esc(s.prescription.number)}` : ''}</div>` : ''}
<hr><div class="c">${esc(s.receipt_footer || 'Thank you!')}</div>
</div></body></html>`;
}

module.exports = { receiptHtml, fmt };
