'use strict';

/**
 * pos/sales.js — shifts, pricing, checkout with split payments (cash, card,
 * mobile wallet, bank, gift card, pay-online QR), held carts, returns,
 * receipts and reports.
 *
 * Prices come from the database, never from the till; a manager may override
 * a line price. Stock rows and batches are locked while a sale is written, so
 * two tills cannot sell the last unit twice when negative stock is off.
 */

const crypto = require('node:crypto');
const { pool } = require('../lib/db');
const logger = require('../utils/logger');
const c = require('./catalog');
const st = require('./stock');
const { computeCart, settle, allocateBatches, qty3 } = require('./pricing');

const { httpError, isId, str, money } = c;
const METHODS = ['cash', 'card', 'wallet', 'bank', 'gift_card', 'online'];

// ── Shifts ───────────────────────────────────────────────────────────────────
async function register(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT r.*, o.name AS outlet_name FROM pos_registers r JOIN pos_outlets o ON o.id = r.outlet_id
      WHERE r.tenant_id = $1 AND r.id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function currentShift(tenantId, registerId) {
  if (!isId(registerId)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM pos_shifts WHERE tenant_id = $1 AND register_id = $2 AND status = 'open'`,
    [tenantId, registerId],
  );
  return rows[0] || null;
}

async function openShift(tenantId, registerId, openingFloat, by) {
  const r = await register(tenantId, registerId);
  if (!r) throw httpError(404, 'Till not found');
  try {
    const { rows } = await pool.query(
      `INSERT INTO pos_shifts (tenant_id, outlet_id, register_id, opened_by, opening_float)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [tenantId, r.outlet_id, r.id, by, money(openingFloat)],
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505')
      throw httpError(409, 'This till already has an open shift');
    throw err;
  }
}

async function cashMove(tenantId, shiftId, b, by) {
  const { rows } = await pool.query(
    `SELECT * FROM pos_shifts WHERE tenant_id = $1 AND id = $2 AND status = 'open'`,
    [tenantId, shiftId],
  );
  if (!rows[0]) throw httpError(404, 'No open shift');
  const amount = money(b.amount);
  if (!amount) throw httpError(400, 'Enter an amount');
  await pool.query(
    `INSERT INTO pos_cash_moves (shift_id, kind, amount, reason, by_email) VALUES ($1,$2,$3,$4,$5)`,
    [
      shiftId,
      b.kind === 'pay_in' ? 'pay_in' : 'pay_out',
      amount,
      str(b.reason, 200),
      by,
    ],
  );
  return shiftReport(tenantId, shiftId);
}

/** Totals for a shift: sales by payment method, refunds, cash expected in the drawer. */
async function shiftReport(tenantId, shiftId) {
  const { rows: s } = await pool.query(
    `SELECT sh.*, r.name AS register_name, o.name AS outlet_name, o.code AS outlet_code
       FROM pos_shifts sh JOIN pos_registers r ON r.id = sh.register_id JOIN pos_outlets o ON o.id = sh.outlet_id
      WHERE sh.tenant_id = $1 AND sh.id = $2`,
    [tenantId, shiftId],
  );
  if (!s[0]) throw httpError(404, 'Shift not found');
  const shift = s[0];
  const { rows: byMethod } = await pool.query(
    `SELECT p.method, COALESCE(sum(p.amount),0)::bigint AS amount, count(*)::int AS n
       FROM pos_sale_payments p JOIN pos_sales x ON x.id = p.sale_id
      WHERE x.shift_id = $1 AND x.status IN ('completed','refunded','partially_refunded') GROUP BY p.method`,
    [shiftId],
  );
  const { rows: totals } = await pool.query(
    `SELECT count(*)::int AS sales, COALESCE(sum(total),0)::bigint AS total, COALESCE(sum(tax_total),0)::bigint AS tax,
            COALESCE(sum(discount_total),0)::bigint AS discounts, COALESCE(sum(change_due),0)::bigint AS change
       FROM pos_sales WHERE shift_id = $1 AND status IN ('completed','refunded','partially_refunded')`,
    [shiftId],
  );
  const { rows: refunds } = await pool.query(
    `SELECT refund_method, COALESCE(sum(amount),0)::bigint AS amount, count(*)::int AS n
       FROM pos_returns WHERE shift_id = $1 GROUP BY refund_method`,
    [shiftId],
  );
  const { rows: moves } = await pool.query(
    `SELECT kind, COALESCE(sum(amount),0)::bigint AS amount FROM pos_cash_moves WHERE shift_id = $1 GROUP BY kind`,
    [shiftId],
  );
  const num = (arr, k, v) => Number(arr.find((x) => x[k] === v)?.amount || 0);
  const expectedCash =
    Number(shift.opening_float) +
    num(byMethod, 'method', 'cash') -
    Number(totals[0].change) +
    num(moves, 'kind', 'pay_in') -
    num(moves, 'kind', 'pay_out') -
    num(refunds, 'refund_method', 'cash');
  return {
    shift,
    sales: totals[0],
    by_method: byMethod,
    refunds,
    cash_moves: moves,
    expected_cash: expectedCash,
    difference:
      shift.counted_cash != null
        ? Number(shift.counted_cash) - Number(shift.expected_cash)
        : null,
  };
}

async function closeShift(tenantId, shiftId, counted, notes, by) {
  const report = await shiftReport(tenantId, shiftId);
  if (report.shift.status !== 'open')
    throw httpError(409, 'This shift is already closed');
  await pool.query(
    `UPDATE pos_shifts SET status = 'closed', closed_at = NOW(), closed_by = $3, counted_cash = $4, expected_cash = $5, notes = $6
      WHERE tenant_id = $1 AND id = $2`,
    [
      tenantId,
      shiftId,
      by,
      money(counted),
      report.expected_cash,
      str(notes, 1000),
    ],
  );
  return shiftReport(tenantId, shiftId);
}

// ── Pricing ──────────────────────────────────────────────────────────────────
async function activePromotions(tenantId, outletId) {
  const { rows } = await pool.query(
    `SELECT * FROM pos_promotions WHERE tenant_id = $1 AND active
       AND (starts_at IS NULL OR starts_at <= NOW()) AND (ends_at IS NULL OR ends_at > NOW())
       AND (cardinality(outlet_ids) = 0 OR $2::uuid = ANY(outlet_ids))`,
    [tenantId, outletId],
  );
  return rows.map((p) => ({
    ...p,
    value: Number(p.value),
    target_ids: p.target_ids || [],
  }));
}

/**
 * Prices a cart from the database. lines: [{ variant_id, qty, discount, price }].
 * `price` is only honoured for managers (or products priced 0, e.g. open-price items).
 */
async function quote(tenantId, outletId, body, { manager = false } = {}) {
  const outlet = await c.outlet(tenantId, outletId);
  if (!outlet) throw httpError(400, 'Choose an outlet');
  const settings = await c.getSettings(tenantId);
  const raw = (Array.isArray(body.lines) ? body.lines : []).filter(
    (l) => isId(l.variant_id) && Number(l.qty) > 0,
  );
  if (!raw.length) throw httpError(400, 'The cart is empty');
  if (raw.length > 500) throw httpError(400, 'Too many lines in one sale');
  const items = await c.variantsByIds(tenantId, [
    ...new Set(raw.map((l) => l.variant_id)),
  ]);
  const lines = raw.map((l) => {
    const it = items.get(l.variant_id);
    if (!it) throw httpError(400, 'A product in the cart no longer exists');
    const qty = qty3(l.qty);
    if (!it.sold_by_weight && qty !== Math.round(qty))
      throw httpError(400, `${it.name} is sold in whole units`);
    let unitPrice = Number(it.price);
    if (
      l.price !== undefined &&
      l.price !== null &&
      Number(l.price) !== unitPrice
    ) {
      if (!manager && unitPrice > 0)
        throw httpError(403, 'Only a manager can change a price');
      unitPrice = money(l.price);
    }
    const discount = money(l.discount);
    if (discount && !manager && discount > Math.round(unitPrice * qty * 0.5))
      throw httpError(403, 'Discounts over 50% need a manager');
    return {
      variant_id: it.variant_id,
      product_id: it.product_id,
      category_id: it.category_id,
      name: it.variant_name ? `${it.name} — ${it.variant_name}` : it.name,
      sku: it.sku || it.barcode || '',
      qty,
      unit_price: unitPrice,
      unit_cost: Number(it.cost),
      discount,
      tax_rate: Number(it.tax_rate),
      track_stock: it.track_stock,
      track_batches: it.track_batches,
      track_serials: it.track_serials,
      prescription_required: it.prescription_required,
      warranty_months: it.warranty_months,
      unit: it.unit,
      serials: Array.isArray(l.serials)
        ? l.serials.map((s) => str(s, 80)).filter(Boolean)
        : [],
    };
  });
  const promotions = await activePromotions(tenantId, outlet.id);
  const cartDiscount = money(body.cart_discount);
  const cartPct = Math.min(
    100,
    Math.max(0, Number(body.cart_discount_percent) || 0),
  );
  if (!manager && cartPct > 20)
    throw httpError(403, 'Cart discounts over 20% need a manager');
  const totals = computeCart(lines, {
    taxInclusive: outlet.tax_inclusive,
    cartDiscount,
    cartDiscountPercent: cartPct,
    promotions,
    roundingStep: settings.rounding_step,
  });
  return { outlet, settings, ...totals };
}

// ── Checkout ─────────────────────────────────────────────────────────────────
async function upsertCustomer(client, tenantId, cust) {
  const phone = str(cust?.phone, 40);
  const name = str(cust?.name, 120);
  if (!phone && !name) return null;
  if (isId(cust?.id)) {
    const { rows } = await client.query(
      `SELECT id FROM visitors WHERE tenant_id = $1 AND id = $2`,
      [tenantId, cust.id],
    );
    if (rows[0]) return rows[0].id;
  }
  if (!phone) return null;
  const { rows } = await client.query(
    `SELECT id FROM visitors WHERE tenant_id = $1 AND phone = $2 LIMIT 1`,
    [tenantId, phone],
  );
  if (rows[0]) return rows[0].id;
  const { rows: b } = await client.query(
    `SELECT id FROM brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1`,
    [tenantId],
  );
  if (!b[0]) return null;
  const { rows: ins } = await client.query(
    `INSERT INTO visitors (tenant_id, brand_id, session_token, display_name, phone, source)
     VALUES ($1,$2,$3,$4,$5,'pos') RETURNING id`,
    [tenantId, b[0].id, `pos_${crypto.randomUUID()}`, name || null, phone],
  );
  return ins[0].id;
}

function cleanPayments(list) {
  return (Array.isArray(list) ? list : []).map((p) => {
    if (!METHODS.includes(p.method))
      throw httpError(400, 'Unknown payment method');
    return {
      method: p.method,
      amount: money(p.amount),
      reference: str(p.reference, 120),
      gift_card_code: str(p.gift_card_code, 40),
    };
  });
}

/** Takes stock out for each line (batches by first expiry, serials as scanned). */
async function takeStock(
  client,
  tenantId,
  outletId,
  lines,
  saleId,
  by,
  allowNegative,
) {
  for (const l of lines) {
    if (!l.track_stock) continue;
    const { rows } = await client.query(
      `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND outlet_id = $2 FOR UPDATE`,
      [l.variant_id, outletId],
    );
    const onHand = Number(rows[0]?.quantity || 0);
    if (l.track_batches) {
      const { rows: bs } = await client.query(
        `SELECT id, expiry_date::text AS expiry_date, quantity FROM pos_batches
          WHERE variant_id = $1 AND outlet_id = $2 AND quantity > 0 FOR UPDATE`,
        [l.variant_id, outletId],
      );
      l.batches = allocateBatches(bs, l.qty).map((a) => ({
        ...a,
        batch_no: undefined,
      }));
      for (const a of l.batches)
        await st.move(client, {
          tenantId,
          variantId: l.variant_id,
          outletId,
          batchId: a.batch_id,
          qty: -a.qty,
          reason: 'sale',
          refId: saleId,
          by,
        });
      continue;
    }
    if (l.track_serials) {
      if (l.serials.length !== l.qty)
        throw httpError(400, `${l.name}: scan ${l.qty} serial number(s)`);
      for (const s of l.serials) {
        const { rowCount } = await client.query(
          `UPDATE pos_serials SET status = 'sold', sale_id = $4,
             warranty_until = CASE WHEN $5 > 0 THEN CURRENT_DATE + ($5 || ' months')::interval ELSE NULL END
            WHERE tenant_id = $1 AND variant_id = $2 AND outlet_id = $3 AND serial = $6 AND status = 'in_stock'`,
          [tenantId, l.variant_id, outletId, saleId, l.warranty_months || 0, s],
        );
        if (!rowCount) throw httpError(409, `Serial ${s} is not in stock here`);
      }
    } else if (!allowNegative && onHand < l.qty) {
      throw httpError(409, `Only ${onHand} ${l.unit} of ${l.name} in stock`);
    }
    await st.move(client, {
      tenantId,
      variantId: l.variant_id,
      outletId,
      qty: -l.qty,
      reason: 'sale',
      refId: saleId,
      by,
    });
  }
}

async function nextNumber(client, outletId) {
  const { rows } = await client.query(
    `UPDATE pos_outlets SET next_sale_no = next_sale_no + 1 WHERE id = $1 RETURNING code, next_sale_no - 1 AS n`,
    [outletId],
  );
  return `${rows[0].code}-${String(rows[0].n).padStart(6, '0')}`;
}

async function recordTenders(tenantId, sale, payments) {
  for (const p of payments) {
    if (p.method === 'online') continue; // recorded by the payment provider's webhook
    try {
      const tx = await require('../payments/service').recordPayment(tenantId, {
        provider: 'pos',
        external_id: `pos:${p.id}`,
        amount: p.amount,
        currency: sale.currency,
        method: p.method,
        customer_name: sale.customer_name,
        reference: p.reference || sale.number,
        note: `POS sale ${sale.number}`,
      });
      if (tx)
        await pool.query(
          `UPDATE pos_sale_payments SET pay_transaction_id = $2 WHERE id = $1`,
          [p.id, tx.id],
        );
    } catch (err) {
      logger.warn(
        { err: err.message, sale: sale.number },
        'pos_tender_record_failed',
      );
    }
  }
}

/**
 * Completes a sale. body: { outlet_id, register_id, lines, cart_discount, cart_discount_percent,
 * customer: {id,name,phone}, payments: [{method, amount, reference, gift_card_code}],
 * prescription: {patient, doctor, number}, notes, held_sale_id }
 */
async function checkout(tenantId, agent, body) {
  const manager = await c.canManage(tenantId, agent, body.outlet_id);
  const q = await quote(tenantId, body.outlet_id, body, { manager });
  const shift = await currentShift(tenantId, body.register_id);
  if (!shift || shift.outlet_id !== q.outlet.id)
    throw httpError(409, 'Open a shift on this till first');
  const needsRx = q.lines.some((l) => l.prescription_required);
  const rx = body.prescription || {};
  if (needsRx && !(str(rx.patient) && str(rx.doctor)))
    throw httpError(
      400,
      'Prescription medicine: enter the patient and doctor names',
    );
  const payments = cleanPayments(body.payments);
  const online = payments.filter((p) => p.method === 'online');
  if (online.length > 1)
    throw httpError(400, 'Only one online payment per sale');
  if (online.length && payments.some((p) => p.method === 'gift_card'))
    throw httpError(
      400,
      'Use a gift card or an online payment in one sale, not both',
    );
  const s = settle(q.total, payments);
  if (s.due > 0) throw httpError(400, `Still due: ${s.due}`);

  // Gift cards are charged first; if the sale then fails they are refunded.
  const pay = require('../payments/service');
  const charged = [];
  for (const p of payments.filter((x) => x.method === 'gift_card')) {
    if (!p.gift_card_code) throw httpError(400, 'Enter the gift card code');
    try {
      const card = await pay.findGiftCard(tenantId, p.gift_card_code);
      if (card.currency !== q.settings.currency)
        throw httpError(400, 'The gift card is in another currency');
      if (Number(card.balance) < p.amount)
        throw httpError(400, `The gift card has only ${card.balance} left`);
      const { rowCount } = await pool.query(
        `UPDATE pay_gift_cards SET balance = balance - $3, updated_at = NOW(),
           activity = activity || jsonb_build_array(jsonb_build_object('type','redeem','amount',$3::bigint,'at',NOW(),'by',$4::text,'note','POS'))
         WHERE tenant_id = $1 AND id = $2 AND balance >= $3 AND status = 'active'
           AND (expires_at IS NULL OR expires_at > NOW())`,
        [tenantId, card.id, p.amount, agent.email],
      );
      if (!rowCount)
        throw httpError(
          409,
          'The gift card cannot be used (inactive, expired or balance changed)',
        );
      charged.push({ id: card.id, amount: p.amount });
      p.reference = p.reference || `Gift card ${card.code || ''}`.trim();
    } catch (err) {
      await refundGiftCards(tenantId, charged, agent.email);
      throw err.status ? err : httpError(400, err.message);
    }
  }

  let sale;
  try {
    sale = await st.tx(async (client) => {
      const number = await nextNumber(client, q.outlet.id);
      const customerId = await upsertCustomer(client, tenantId, body.customer);
      const awaiting = online.length > 0;
      const { rows } = await client.query(
        `INSERT INTO pos_sales (tenant_id, outlet_id, register_id, shift_id, number, status, customer_id, customer_name,
           customer_phone, currency, subtotal, discount_total, tax_total, rounding, total, paid_total, change_due, cart,
           prescription, notes, cashier_email, receipt_token, completed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
        [
          tenantId,
          q.outlet.id,
          shift.register_id,
          shift.id,
          number,
          awaiting ? 'awaiting_payment' : 'completed',
          customerId,
          str(body.customer?.name, 120),
          str(body.customer?.phone, 40),
          q.settings.currency,
          q.subtotal,
          q.discount,
          q.tax,
          q.rounding,
          q.total,
          s.paid,
          s.change,
          awaiting ? JSON.stringify({ body, manager }) : null,
          needsRx
            ? JSON.stringify({
                patient: str(rx.patient, 120),
                doctor: str(rx.doctor, 120),
                number: str(rx.number, 60),
              })
            : null,
          str(body.notes, 1000),
          agent.email,
          crypto.randomBytes(16).toString('base64url'),
          awaiting ? null : new Date(),
        ],
      );
      const row = rows[0];
      if (!awaiting)
        await takeStock(
          client,
          tenantId,
          q.outlet.id,
          q.lines,
          row.id,
          agent.email,
          q.settings.allow_negative_stock,
        );
      for (const l of q.lines) {
        await client.query(
          `INSERT INTO pos_sale_lines (sale_id, variant_id, product_id, name, sku, qty, unit_price, unit_cost, discount,
             tax_rate, tax, total, promo_name, batches, serials)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            row.id,
            l.variant_id,
            l.product_id,
            l.name,
            l.sku,
            l.qty,
            l.unit_price,
            l.unit_cost,
            l.discount + l.cart_discount,
            l.tax_rate,
            l.tax,
            l.total,
            l.promo_name,
            JSON.stringify(l.batches || []),
            l.serials,
          ],
        );
      }
      const saved = [];
      for (const p of payments) {
        const { rows: pr } = await client.query(
          `INSERT INTO pos_sale_payments (sale_id, method, amount, reference) VALUES ($1,$2,$3,$4) RETURNING *`,
          [row.id, p.method, p.amount, p.reference],
        );
        saved.push(pr[0]);
      }
      if (isId(body.held_sale_id))
        await client.query(
          `DELETE FROM pos_sales WHERE tenant_id = $1 AND id = $2 AND status = 'held'`,
          [tenantId, body.held_sale_id],
        );
      row.payments = saved;
      return row;
    });
  } catch (err) {
    await refundGiftCards(tenantId, charged, agent.email);
    throw err;
  }

  if (online.length) {
    const inv = await pay.createDocument(
      tenantId,
      {
        customer_name:
          sale.customer_name || `Walk-in customer (${sale.number})`,
        customer_phone: sale.customer_phone,
        currency: sale.currency,
        title: `${q.outlet.name} — ${sale.number}`,
        line_items: [
          {
            description: `Purchase ${sale.number}`,
            quantity: 1,
            unit_price: online[0].amount,
          },
        ],
      },
      { kind: 'invoice', by: agent.email },
    );
    await pool.query(`UPDATE pos_sales SET invoice_id = $2 WHERE id = $1`, [
      sale.id,
      inv.id,
    ]);
    sale.invoice_id = inv.id;
    sale.pay_url = inv.public_url;
  } else {
    await recordTenders(tenantId, sale, sale.payments);
  }
  return getSale(tenantId, sale.id).then((x) => ({
    ...x,
    pay_url: sale.pay_url,
  }));
}

async function refundGiftCards(tenantId, charged, by) {
  for (const g of charged)
    await pool
      .query(
        `UPDATE pay_gift_cards SET balance = balance + $3,
           activity = activity || jsonb_build_array(jsonb_build_object('type','reversal','amount',$3::bigint,'at',NOW(),'by',$4::text,'note','POS sale failed'))
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, g.id, g.amount, by],
      )
      .catch(() => {});
}

/** Finishes a sale that was waiting for its online payment. */
async function finishOnline(tenantId, saleId) {
  const done = await st.tx(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM pos_sales WHERE tenant_id = $1 AND id = $2 AND status = 'awaiting_payment' FOR UPDATE`,
      [tenantId, saleId],
    );
    const sale = rows[0];
    if (!sale) return null;
    const { body, manager } = sale.cart || {};
    const q = await quote(tenantId, sale.outlet_id, body, { manager });
    // The customer has already paid, so never refuse here for low stock.
    await takeStock(
      client,
      tenantId,
      sale.outlet_id,
      q.lines,
      sale.id,
      sale.cashier_email,
      true,
    );
    for (const l of q.lines.filter((x) => x.batches?.length))
      await client.query(
        `UPDATE pos_sale_lines SET batches = $3 WHERE sale_id = $1 AND variant_id = $2`,
        [sale.id, l.variant_id, JSON.stringify(l.batches)],
      );
    await client.query(
      `UPDATE pos_sales SET status = 'completed', completed_at = NOW(), cart = NULL WHERE id = $1`,
      [sale.id],
    );
    return sale;
  });
  if (done) {
    const { rows } = await pool.query(
      `SELECT * FROM pos_sale_payments WHERE sale_id = $1`,
      [saleId],
    );
    await recordTenders(tenantId, done, rows);
  }
  return done;
}

/** Payment hook: an invoice created for a POS sale was paid online. */
async function onPaymentEvent(tenantId, tx) {
  if (!tx?.invoice_id || tx.status !== 'succeeded') return;
  const { rows } = await pool.query(
    `SELECT id FROM pos_sales WHERE tenant_id = $1 AND invoice_id = $2 AND status = 'awaiting_payment'`,
    [tenantId, tx.invoice_id],
  );
  if (rows[0]) {
    await pool.query(
      `UPDATE pos_sale_payments SET pay_transaction_id = $2, reference = $3 WHERE sale_id = $1 AND method = 'online'`,
      [rows[0].id, tx.id, tx.provider],
    );
    await finishOnline(tenantId, rows[0].id);
  }
}

/** Cancels a sale that is still waiting for its online payment (gift cards are refunded). */
async function cancelAwaiting(tenantId, saleId, by) {
  const { rows } = await pool.query(
    `UPDATE pos_sales SET status = 'void' WHERE tenant_id = $1 AND id = $2 AND status = 'awaiting_payment' RETURNING id`,
    [tenantId, saleId],
  );
  if (!rows[0])
    throw httpError(
      409,
      'Only sales waiting for an online payment can be cancelled here',
    );
  const { rows: gc } = await pool.query(
    `SELECT amount, reference FROM pos_sale_payments WHERE sale_id = $1 AND method = 'gift_card'`,
    [saleId],
  );
  if (gc.length)
    logger.info({ saleId, by }, 'pos_awaiting_cancelled_with_gift_card');
  return getSale(tenantId, saleId);
}

// ── Held carts ───────────────────────────────────────────────────────────────
async function holdCart(tenantId, agent, body) {
  const outlet = await c.outlet(tenantId, body.outlet_id);
  if (!outlet) throw httpError(400, 'Choose an outlet');
  const lines = (body.lines || []).filter((l) => isId(l.variant_id));
  if (!lines.length) throw httpError(400, 'The cart is empty');
  const { rows } = await pool.query(
    `INSERT INTO pos_sales (tenant_id, outlet_id, register_id, number, status, currency, cart, customer_name, cashier_email, receipt_token, notes)
     VALUES ($1,$2,$3,$4,'held',$5,$6,$7,$8,$9,$10) RETURNING id, number, created_at`,
    [
      tenantId,
      outlet.id,
      isId(body.register_id) ? body.register_id : null,
      `HOLD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      (await c.getSettings(tenantId)).currency,
      JSON.stringify({ ...body, lines }),
      str(body.customer?.name, 120),
      agent.email,
      crypto.randomBytes(16).toString('base64url'),
      str(body.label || body.notes, 200),
    ],
  );
  return rows[0];
}

async function heldCarts(tenantId, outletId) {
  const { rows } = await pool.query(
    `SELECT id, number, customer_name, notes, cart, cashier_email, created_at FROM pos_sales
      WHERE tenant_id = $1 AND outlet_id = $2 AND status = 'held' ORDER BY created_at`,
    [tenantId, outletId],
  );
  return rows;
}

async function deleteHeld(tenantId, id) {
  await pool.query(
    `DELETE FROM pos_sales WHERE tenant_id = $1 AND id = $2 AND status = 'held'`,
    [tenantId, id],
  );
}

// ── Sales, returns, receipts ─────────────────────────────────────────────────
async function getSale(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT s.*, o.name AS outlet_name, o.address AS outlet_address, o.phone AS outlet_phone, o.tax_number,
            o.receipt_header, o.receipt_footer, o.tax_inclusive, r.name AS register_name,
       COALESCE((SELECT json_agg(l ORDER BY l.name) FROM pos_sale_lines l WHERE l.sale_id = s.id), '[]') AS lines,
       COALESCE((SELECT json_agg(p ORDER BY p.created_at) FROM pos_sale_payments p WHERE p.sale_id = s.id), '[]') AS payments,
       COALESCE((SELECT json_agg(x ORDER BY x.created_at) FROM pos_returns x WHERE x.sale_id = s.id), '[]') AS returns
     FROM pos_sales s JOIN pos_outlets o ON o.id = s.outlet_id LEFT JOIN pos_registers r ON r.id = s.register_id
     WHERE s.tenant_id = $1 AND s.id = $2`,
    [tenantId, id],
  );
  const sale = rows[0];
  if (!sale) return null;
  delete sale.cart;
  // BIGINT money columns come back from pg as strings; the API returns numbers.
  for (const k of [
    'subtotal',
    'discount_total',
    'tax_total',
    'rounding',
    'total',
    'paid_total',
    'change_due',
    'refunded_total',
  ])
    sale[k] = Number(sale[k]);
  for (const l of sale.lines)
    for (const k of ['unit_price', 'unit_cost', 'discount', 'tax', 'total'])
      l[k] = Number(l[k]);
  for (const p of sale.payments) p.amount = Number(p.amount);
  for (const r of sale.returns) r.amount = Number(r.amount);
  if (sale.invoice_id && sale.status === 'awaiting_payment') {
    const inv = await require('../payments/service')
      .getDocument(tenantId, sale.invoice_id)
      .catch(() => null);
    sale.pay_url = inv?.public_url || null;
  }
  return sale;
}

async function listSales(
  tenantId,
  { outletId, from, to, q, status, limit = 100 } = {},
) {
  const params = [tenantId];
  const where = [`s.tenant_id = $1`, `s.status <> 'held'`];
  if (isId(outletId)) {
    params.push(outletId);
    where.push(`s.outlet_id = $${params.length}`);
  }
  if (from) {
    params.push(new Date(from));
    where.push(`s.created_at >= $${params.length}`);
  }
  if (to) {
    params.push(new Date(to));
    where.push(`s.created_at < $${params.length}`);
  }
  if (q) {
    params.push(`%${String(q).toLowerCase()}%`);
    where.push(
      `(lower(s.number) LIKE $${params.length} OR lower(s.customer_name) LIKE $${params.length} OR s.customer_phone LIKE $${params.length})`,
    );
  }
  if (status) {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  params.push(Math.min(500, Number(limit) || 100));
  const { rows } = await pool.query(
    `SELECT s.id, s.number, s.status, s.total, s.currency, s.customer_name, s.customer_phone, s.cashier_email,
            s.created_at, s.refunded_total, o.name AS outlet_name,
            (SELECT string_agg(DISTINCT p.method, ', ') FROM pos_sale_payments p WHERE p.sale_id = s.id) AS methods
       FROM pos_sales s JOIN pos_outlets o ON o.id = s.outlet_id
      WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows;
}

/**
 * Refunds items. lines: [{ line_id, qty }]; restock puts them back in stock
 * (into the batches they came from). Refund value is the line's paid price.
 */
async function returnItems(tenantId, agent, saleId, b) {
  const sale = await getSale(tenantId, saleId);
  if (!sale) throw httpError(404, 'Sale not found');
  if (!['completed', 'partially_refunded'].includes(sale.status))
    throw httpError(409, 'This sale cannot be refunded');
  if (!(await c.canManage(tenantId, agent, sale.outlet_id)))
    throw httpError(403, 'Refunds need a manager');
  const method = ['cash', 'card', 'wallet', 'bank', 'store_credit'].includes(
    b.refund_method,
  )
    ? b.refund_method
    : 'cash';
  const restock = b.restock !== false;
  const shift = isId(b.register_id)
    ? await currentShift(tenantId, b.register_id)
    : null;
  const byId = new Map(sale.lines.map((l) => [l.id, l]));
  const picked = (b.lines || [])
    .map((r) => ({ line: byId.get(r.line_id), qty: qty3(r.qty) }))
    .filter((x) => x.line && x.qty > 0);
  if (!picked.length) throw httpError(400, 'Choose the items to refund');
  let amount = 0;
  const detail = [];
  for (const { line, qty } of picked) {
    const left = qty3(Number(line.qty) - Number(line.returned_qty));
    if (qty > left)
      throw httpError(400, `${line.name}: only ${left} can still be returned`);
    const value = Math.round((Number(line.total) * qty) / Number(line.qty));
    amount += value;
    detail.push({
      line_id: line.id,
      variant_id: line.variant_id,
      name: line.name,
      qty,
      amount: value,
    });
  }
  await st.tx(async (client) => {
    for (const { line, qty } of picked) {
      await client.query(
        `UPDATE pos_sale_lines SET returned_qty = returned_qty + $2 WHERE id = $1`,
        [line.id, qty],
      );
      if (!restock) continue;
      const { rows: p } = await client.query(
        `SELECT track_stock, track_serials FROM pos_products WHERE id = $1`,
        [line.product_id],
      );
      if (!p[0]?.track_stock) continue;
      if (p[0].track_serials) {
        for (const s of (line.serials || []).slice(0, qty))
          await client.query(
            `UPDATE pos_serials SET status = 'in_stock', sale_id = NULL, warranty_until = NULL
              WHERE tenant_id = $1 AND variant_id = $2 AND serial = $3`,
            [tenantId, line.variant_id, s],
          );
      }
      // Put batch stock back where it came from, latest allocations first.
      let left = qty;
      for (const a of [...(line.batches || [])].reverse()) {
        if (left <= 0) break;
        const back = Math.min(left, Number(a.qty));
        await st.move(client, {
          tenantId,
          variantId: line.variant_id,
          outletId: sale.outlet_id,
          batchId: a.batch_id,
          qty: back,
          reason: 'return',
          refId: sale.id,
          by: agent.email,
        });
        left = qty3(left - back);
      }
      if (left > 0)
        await st.move(client, {
          tenantId,
          variantId: line.variant_id,
          outletId: sale.outlet_id,
          qty: left,
          reason: 'return',
          refId: sale.id,
          by: agent.email,
        });
    }
    await client.query(
      `INSERT INTO pos_returns (tenant_id, sale_id, shift_id, lines, amount, refund_method, restock, reason, by_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        tenantId,
        sale.id,
        shift?.id || null,
        JSON.stringify(detail),
        amount,
        method,
        restock,
        str(b.reason, 300),
        agent.email,
      ],
    );
    const refunded = Number(sale.refunded_total) + amount;
    await client.query(
      `UPDATE pos_sales SET refunded_total = $2, status = $3 WHERE id = $1`,
      [
        sale.id,
        refunded,
        refunded >= Number(sale.total) ? 'refunded' : 'partially_refunded',
      ],
    );
  });
  return getSale(tenantId, saleId);
}

async function receiptByToken(token) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token || '')) return null;
  const { rows } = await pool.query(
    `SELECT tenant_id, id FROM pos_sales WHERE receipt_token = $1 AND status <> 'held'`,
    [token],
  );
  return rows[0] ? getSale(rows[0].tenant_id, rows[0].id) : null;
}

// ── Reports ──────────────────────────────────────────────────────────────────
async function report(tenantId, { from, to, outletId } = {}) {
  const f = from ? new Date(from) : new Date(Date.now() - 30 * 864e5);
  const t = to ? new Date(to) : new Date();
  const params = [tenantId, f, t];
  let of = '';
  if (isId(outletId)) {
    params.push(outletId);
    of = `AND s.outlet_id = $4`;
  }
  const base = `FROM pos_sales s WHERE s.tenant_id = $1 AND s.created_at >= $2 AND s.created_at < $3
                AND s.status IN ('completed','refunded','partially_refunded') ${of}`;
  const [summary, byDay, byProduct, byCategory, byCashier, byMethod, byOutlet] =
    await Promise.all([
      pool.query(
        `SELECT count(*)::int AS sales, COALESCE(sum(s.total),0)::bigint AS revenue, COALESCE(sum(s.tax_total),0)::bigint AS tax,
              COALESCE(sum(s.discount_total),0)::bigint AS discounts, COALESCE(sum(s.refunded_total),0)::bigint AS refunds,
              COALESCE((SELECT sum(l.unit_cost * (l.qty - l.returned_qty)) FROM pos_sale_lines l JOIN pos_sales s ON s.id = l.sale_id
                        WHERE s.tenant_id = $1 AND s.created_at >= $2 AND s.created_at < $3
                          AND s.status IN ('completed','refunded','partially_refunded') ${of}),0)::bigint AS cost ${base}`,
        params,
      ),
      pool.query(
        `SELECT to_char(date_trunc('day', s.created_at), 'YYYY-MM-DD') AS day, count(*)::int AS sales,
              COALESCE(sum(s.total - s.refunded_total),0)::bigint AS revenue ${base} GROUP BY 1 ORDER BY 1`,
        params,
      ),
      pool.query(
        `SELECT l.product_id, l.name, sum(l.qty - l.returned_qty)::numeric(14,3) AS qty,
              sum(l.total * (l.qty - l.returned_qty) / NULLIF(l.qty,0))::bigint AS revenue,
              sum(l.unit_cost * (l.qty - l.returned_qty))::bigint AS cost
         FROM pos_sale_lines l JOIN pos_sales s ON s.id = l.sale_id
        WHERE s.tenant_id = $1 AND s.created_at >= $2 AND s.created_at < $3
          AND s.status IN ('completed','refunded','partially_refunded') ${of}
        GROUP BY l.product_id, l.name ORDER BY revenue DESC NULLS LAST LIMIT 50`,
        params,
      ),
      pool.query(
        `SELECT COALESCE(c.name, 'Uncategorised') AS category, sum(l.total * (l.qty - l.returned_qty) / NULLIF(l.qty,0))::bigint AS revenue
         FROM pos_sale_lines l JOIN pos_sales s ON s.id = l.sale_id JOIN pos_products p ON p.id = l.product_id
         LEFT JOIN pos_categories c ON c.id = p.category_id
        WHERE s.tenant_id = $1 AND s.created_at >= $2 AND s.created_at < $3
          AND s.status IN ('completed','refunded','partially_refunded') ${of}
        GROUP BY 1 ORDER BY 2 DESC NULLS LAST`,
        params,
      ),
      pool.query(
        `SELECT s.cashier_email, count(*)::int AS sales, COALESCE(sum(s.total),0)::bigint AS revenue ${base} GROUP BY 1 ORDER BY 3 DESC`,
        params,
      ),
      pool.query(
        `SELECT p.method, COALESCE(sum(p.amount),0)::bigint AS amount FROM pos_sale_payments p JOIN pos_sales s ON s.id = p.sale_id
        WHERE s.tenant_id = $1 AND s.created_at >= $2 AND s.created_at < $3
          AND s.status IN ('completed','refunded','partially_refunded') ${of} GROUP BY 1 ORDER BY 2 DESC`,
        params,
      ),
      pool.query(
        `SELECT o.name AS outlet, count(*)::int AS sales, COALESCE(sum(s.total),0)::bigint AS revenue
         FROM pos_sales s JOIN pos_outlets o ON o.id = s.outlet_id
        WHERE s.tenant_id = $1 AND s.created_at >= $2 AND s.created_at < $3
          AND s.status IN ('completed','refunded','partially_refunded') ${of} GROUP BY 1 ORDER BY 3 DESC`,
        params,
      ),
    ]);
  const sum = summary.rows[0];
  return {
    from: f,
    to: t,
    summary: {
      ...sum,
      gross_profit:
        Number(sum.revenue) -
        Number(sum.refunds) -
        Number(sum.tax) -
        Number(sum.cost),
    },
    by_day: byDay.rows,
    by_product: byProduct.rows,
    by_category: byCategory.rows,
    by_cashier: byCashier.rows,
    by_method: byMethod.rows,
    by_outlet: byOutlet.rows,
  };
}

// ── Promotions ───────────────────────────────────────────────────────────────
async function listPromotions(tenantId) {
  const { rows } = await pool.query(
    `SELECT * FROM pos_promotions WHERE tenant_id = $1 ORDER BY active DESC, name`,
    [tenantId],
  );
  return rows;
}

async function savePromotion(tenantId, b, id = null) {
  const f = {
    name: str(b.name, 120),
    kind: ['percent', 'amount', 'buy_x_get_y'].includes(b.kind)
      ? b.kind
      : 'percent',
    value: Math.max(0, Number(b.value) || 0),
    buy_qty: Math.max(1, Math.round(Number(b.buy_qty) || 1)),
    get_qty: Math.max(1, Math.round(Number(b.get_qty) || 1)),
    scope: ['all', 'category', 'product'].includes(b.scope) ? b.scope : 'all',
    target_ids: (Array.isArray(b.target_ids) ? b.target_ids : []).filter(isId),
    min_qty: Math.max(0, Number(b.min_qty) || 0),
    outlet_ids: (Array.isArray(b.outlet_ids) ? b.outlet_ids : []).filter(isId),
    starts_at: b.starts_at ? new Date(b.starts_at) : null,
    ends_at: b.ends_at ? new Date(b.ends_at) : null,
    active: b.active !== undefined ? Boolean(b.active) : true,
  };
  if (!f.name) throw httpError(400, 'Promotion name is required');
  if (f.kind === 'percent' && f.value > 100)
    throw httpError(400, 'A percentage cannot be over 100');
  if (f.scope !== 'all' && !f.target_ids.length)
    throw httpError(400, 'Choose the products or categories');
  const keys = Object.keys(f);
  if (id) {
    const { rowCount } = await pool.query(
      `UPDATE pos_promotions SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, ...Object.values(f)],
    );
    if (!rowCount) throw httpError(404, 'Promotion not found');
    return { id, ...f };
  }
  const { rows } = await pool.query(
    `INSERT INTO pos_promotions (tenant_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
    [tenantId, ...Object.values(f)],
  );
  return rows[0];
}

module.exports = {
  cleanPayments,
  register,
  currentShift,
  openShift,
  cashMove,
  shiftReport,
  closeShift,
  quote,
  checkout,
  finishOnline,
  onPaymentEvent,
  cancelAwaiting,
  holdCart,
  heldCarts,
  deleteHeld,
  getSale,
  listSales,
  returnItems,
  receiptByToken,
  report,
  listPromotions,
  savePromotion,
};
