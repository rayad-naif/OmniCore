'use strict';

/**
 * pos/stock.js — stock levels, adjustments and counts, batches and serial
 * numbers, suppliers, purchase orders and receiving, transfers, alerts.
 * Every change goes through move(), which updates pos_stock and writes the
 * pos_stock_moves ledger in the caller's transaction.
 */

const { pool } = require('../lib/db');
const c = require('./catalog');
const { qty3 } = require('./pricing');

const { httpError, isId, str, money } = c;

/** Changes stock by `qty` (negative = out) and records why. */
async function move(client, m) {
  await client.query(
    `INSERT INTO pos_stock (variant_id, outlet_id, tenant_id, quantity) VALUES ($1,$2,$3,$4)
     ON CONFLICT (variant_id, outlet_id) DO UPDATE SET quantity = pos_stock.quantity + $4`,
    [m.variantId, m.outletId, m.tenantId, qty3(m.qty)],
  );
  if (m.batchId)
    await client.query(
      `UPDATE pos_batches SET quantity = quantity + $2 WHERE id = $1`,
      [m.batchId, qty3(m.qty)],
    );
  await client.query(
    `INSERT INTO pos_stock_moves (tenant_id, variant_id, outlet_id, batch_id, qty, reason, ref_id, note, by_email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      m.tenantId,
      m.variantId,
      m.outletId,
      m.batchId || null,
      qty3(m.qty),
      m.reason,
      m.refId || null,
      str(m.note, 300),
      m.by || null,
    ],
  );
}

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function checkOutlet(tenantId, outletId) {
  const o = await c.outlet(tenantId, outletId);
  if (!o) throw httpError(400, 'Choose an outlet');
  return o;
}

async function checkVariant(client, tenantId, variantId) {
  if (!isId(variantId)) throw httpError(400, 'Unknown product');
  const { rows } = await client.query(
    `SELECT v.id, v.cost, p.track_batches, p.track_serials, p.warranty_months, p.name
       FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
      WHERE v.tenant_id = $1 AND v.id = $2`,
    [tenantId, variantId],
  );
  if (!rows[0]) throw httpError(400, 'Unknown product');
  return rows[0];
}

/**
 * Adds stock that arrived (opening stock, a delivery outside a purchase order,
 * or a purchase order line). Batch-tracked products need a batch number
 * (expiry optional); serial-tracked products need one serial per unit.
 */
async function receiveLine(
  client,
  tenantId,
  outletId,
  line,
  { reason = 'receive', refId = null, by, note = '' } = {},
) {
  const v = await checkVariant(client, tenantId, line.variant_id);
  const qty = qty3(line.qty);
  if (!(qty > 0)) throw httpError(400, `Enter a quantity for ${v.name}`);
  const cost =
    line.unit_cost !== undefined ? money(line.unit_cost) : Number(v.cost);
  let batchId = null;
  if (v.track_batches) {
    const batchNo = str(line.batch_no, 60);
    if (!batchNo) throw httpError(400, `${v.name} needs a batch number`);
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(line.expiry_date || '')
      ? line.expiry_date
      : null;
    const { rows } = await client.query(
      `INSERT INTO pos_batches (tenant_id, variant_id, outlet_id, batch_no, expiry_date, quantity, cost)
       VALUES ($1,$2,$3,$4,$5,0,$6) RETURNING id`,
      [tenantId, v.id, outletId, batchNo, expiry, cost],
    );
    batchId = rows[0].id;
  }
  if (v.track_serials) {
    const serials = (
      Array.isArray(line.serials)
        ? line.serials
        : String(line.serials || '').split(/[\s,]+/)
    )
      .map((s) => str(s, 80))
      .filter(Boolean);
    if (serials.length !== qty)
      throw httpError(
        400,
        `${v.name}: enter ${qty} serial numbers (one per unit), got ${serials.length}`,
      );
    for (const s of serials) {
      const r = await client.query(
        `INSERT INTO pos_serials (tenant_id, variant_id, outlet_id, serial) VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id, variant_id, serial) DO UPDATE SET status = 'in_stock', outlet_id = $3, sale_id = NULL
           WHERE pos_serials.status <> 'in_stock'
         RETURNING id`,
        [tenantId, v.id, outletId, s],
      );
      if (!r.rows.length)
        throw httpError(409, `Serial ${s} is already in stock`);
    }
  }
  if (cost && cost !== Number(v.cost))
    await client.query(`UPDATE pos_variants SET cost = $2 WHERE id = $1`, [
      v.id,
      cost,
    ]);
  await move(client, {
    tenantId,
    variantId: v.id,
    outletId,
    batchId,
    qty,
    reason,
    refId,
    note,
    by,
  });
  return { variant_id: v.id, qty, batch_id: batchId };
}

async function receive(tenantId, outletId, lines, by, note) {
  await checkOutlet(tenantId, outletId);
  if (!Array.isArray(lines) || !lines.length)
    throw httpError(400, 'Add at least one product');
  return tx(async (client) => {
    const out = [];
    for (const l of lines)
      out.push(
        await receiveLine(client, tenantId, outletId, l, {
          by,
          note,
          reason: 'receive',
        }),
      );
    return out;
  });
}

/**
 * Corrects stock. mode 'add' changes by qty (+/-); mode 'set' makes the
 * on-hand quantity equal qty (a stock count). For batch products, pass batch_id.
 */
async function adjust(tenantId, outletId, b, by) {
  await checkOutlet(tenantId, outletId);
  const reason = b.mode === 'set' ? 'count' : 'adjust';
  return tx(async (client) => {
    const v = await checkVariant(client, tenantId, b.variant_id);
    if (v.track_serials)
      throw httpError(
        400,
        'Change serial-numbered stock by receiving or selling the serials',
      );
    let batchId = null;
    let current;
    if (v.track_batches) {
      if (!isId(b.batch_id))
        throw httpError(400, 'Choose the batch to correct');
      const { rows } = await client.query(
        `SELECT id, quantity FROM pos_batches WHERE id = $1 AND variant_id = $2 AND outlet_id = $3 FOR UPDATE`,
        [b.batch_id, v.id, outletId],
      );
      if (!rows[0]) throw httpError(404, 'Batch not found');
      batchId = rows[0].id;
      current = Number(rows[0].quantity);
    } else {
      const { rows } = await client.query(
        `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND outlet_id = $2 FOR UPDATE`,
        [v.id, outletId],
      );
      current = Number(rows[0]?.quantity || 0);
    }
    const target = Number(b.qty);
    if (!Number.isFinite(target)) throw httpError(400, 'Enter a quantity');
    const diff = qty3(b.mode === 'set' ? target - current : target);
    if (!diff) return { changed: 0 };
    if (batchId && current + diff < 0)
      throw httpError(400, 'A batch cannot go below zero');
    await move(client, {
      tenantId,
      variantId: v.id,
      outletId,
      batchId,
      qty: diff,
      reason,
      note: b.note || '',
      by,
    });
    return { changed: diff };
  });
}

/** Stock on hand per variant for an outlet (or all outlets). */
async function levels(tenantId, { outletId, q, lowOnly, limit = 300 } = {}) {
  const params = [tenantId];
  const where = ['p.tenant_id = $1', 'p.track_stock', 'v.active'];
  let outletFilter = '';
  if (isId(outletId)) {
    params.push(outletId);
    outletFilter = `AND s.outlet_id = $${params.length}`;
  }
  if (q) {
    params.push(`%${String(q).toLowerCase()}%`, String(q).trim());
    where.push(
      `(lower(p.name) LIKE $${params.length - 1} OR v.barcode = $${params.length} OR lower(v.sku) = lower($${params.length}))`,
    );
  }
  const qtyExpr = `COALESCE((SELECT sum(s.quantity) FROM pos_stock s WHERE s.variant_id = v.id ${outletFilter}), 0)`;
  if (lowOnly) where.push(`${qtyExpr} <= p.reorder_level`);
  params.push(Math.min(1000, Number(limit) || 300));
  const { rows } = await pool.query(
    `SELECT v.id AS variant_id, p.id AS product_id, p.name, v.name AS variant_name, v.sku, v.barcode, p.unit,
            p.reorder_level, p.track_batches, p.track_serials, v.cost, v.price, ${qtyExpr} AS quantity,
            c.name AS category_name
       FROM pos_variants v JOIN pos_products p ON p.id = v.product_id LEFT JOIN pos_categories c ON c.id = p.category_id
      WHERE ${where.join(' AND ')}
      ORDER BY (${qtyExpr} <= p.reorder_level) DESC, p.name LIMIT $${params.length}`,
    params,
  );
  return rows;
}

async function batches(tenantId, { variantId, outletId, expiringDays } = {}) {
  const params = [tenantId];
  const where = ['b.tenant_id = $1', 'b.quantity > 0'];
  if (isId(variantId)) {
    params.push(variantId);
    where.push(`b.variant_id = $${params.length}`);
  }
  if (isId(outletId)) {
    params.push(outletId);
    where.push(`b.outlet_id = $${params.length}`);
  }
  if (
    expiringDays !== undefined &&
    expiringDays !== null &&
    expiringDays !== ''
  ) {
    params.push(Math.max(0, Math.min(3650, Number(expiringDays) || 0)));
    where.push(
      `b.expiry_date IS NOT NULL AND b.expiry_date <= CURRENT_DATE + $${params.length}::int`,
    );
  }
  const { rows } = await pool.query(
    `SELECT b.*, p.name, v.name AS variant_name, o.name AS outlet_name,
            (b.expiry_date < CURRENT_DATE) AS expired
       FROM pos_batches b JOIN pos_variants v ON v.id = b.variant_id JOIN pos_products p ON p.id = v.product_id
       JOIN pos_outlets o ON o.id = b.outlet_id
      WHERE ${where.join(' AND ')} ORDER BY b.expiry_date NULLS LAST, p.name LIMIT 1000`,
    params,
  );
  return rows;
}

async function serials(
  tenantId,
  { variantId, outletId, status = 'in_stock', q } = {},
) {
  const params = [tenantId];
  const where = ['s.tenant_id = $1'];
  if (isId(variantId)) {
    params.push(variantId);
    where.push(`s.variant_id = $${params.length}`);
  }
  if (isId(outletId)) {
    params.push(outletId);
    where.push(`s.outlet_id = $${params.length}`);
  }
  if (['in_stock', 'sold', 'returned'].includes(status)) {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  if (q) {
    params.push(String(q).trim());
    where.push(`s.serial = $${params.length}`);
  }
  const { rows } = await pool.query(
    `SELECT s.*, p.name, v.name AS variant_name FROM pos_serials s
       JOIN pos_variants v ON v.id = s.variant_id JOIN pos_products p ON p.id = v.product_id
      WHERE ${where.join(' AND ')} ORDER BY s.serial LIMIT 500`,
    params,
  );
  return rows;
}

async function history(tenantId, { variantId, outletId, limit = 200 } = {}) {
  const params = [tenantId];
  const where = ['m.tenant_id = $1'];
  if (isId(variantId)) {
    params.push(variantId);
    where.push(`m.variant_id = $${params.length}`);
  }
  if (isId(outletId)) {
    params.push(outletId);
    where.push(`m.outlet_id = $${params.length}`);
  }
  params.push(Math.min(1000, Number(limit) || 200));
  const { rows } = await pool.query(
    `SELECT m.*, p.name, v.name AS variant_name, o.name AS outlet_name, b.batch_no
       FROM pos_stock_moves m JOIN pos_variants v ON v.id = m.variant_id JOIN pos_products p ON p.id = v.product_id
       JOIN pos_outlets o ON o.id = m.outlet_id LEFT JOIN pos_batches b ON b.id = m.batch_id
      WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows;
}

// ── Suppliers ────────────────────────────────────────────────────────────────
async function listSuppliers(tenantId) {
  const { rows } = await pool.query(
    `SELECT * FROM pos_suppliers WHERE tenant_id = $1 ORDER BY name`,
    [tenantId],
  );
  return rows;
}

async function saveSupplier(tenantId, b, id = null) {
  const f = {
    name: str(b.name, 160),
    contact: str(b.contact, 120),
    phone: str(b.phone, 40),
    email: str(b.email, 160),
    address: str(b.address, 400),
    tax_number: str(b.tax_number, 60),
    notes: str(b.notes, 2000),
  };
  if (!f.name) throw httpError(400, 'Supplier name is required');
  const keys = Object.keys(f);
  if (id) {
    const { rowCount } = await pool.query(
      `UPDATE pos_suppliers SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id, ...Object.values(f)],
    );
    if (!rowCount) throw httpError(404, 'Supplier not found');
    return { id, ...f };
  }
  const { rows } = await pool.query(
    `INSERT INTO pos_suppliers (tenant_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
    [tenantId, ...Object.values(f)],
  );
  return rows[0];
}

// ── Purchase orders ──────────────────────────────────────────────────────────
async function getPo(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT po.*, s.name AS supplier_name, o.name AS outlet_name,
       COALESCE((SELECT json_agg(json_build_object('id', l.id, 'variant_id', l.variant_id, 'qty_ordered', l.qty_ordered,
          'qty_received', l.qty_received, 'unit_cost', l.unit_cost, 'name', p.name, 'variant_name', v.name,
          'track_batches', p.track_batches, 'track_serials', p.track_serials, 'barcode', v.barcode) ORDER BY p.name)
          FROM pos_po_lines l JOIN pos_variants v ON v.id = l.variant_id JOIN pos_products p ON p.id = v.product_id
          WHERE l.po_id = po.id), '[]') AS lines
     FROM pos_purchase_orders po LEFT JOIN pos_suppliers s ON s.id = po.supplier_id
     JOIN pos_outlets o ON o.id = po.outlet_id WHERE po.tenant_id = $1 AND po.id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function listPos(tenantId, { status } = {}) {
  const params = [tenantId];
  let f = '';
  if (status) {
    params.push(status);
    f = `AND po.status = $2`;
  }
  const { rows } = await pool.query(
    `SELECT po.id, po.number, po.status, po.created_at, po.expected_at, s.name AS supplier_name, o.name AS outlet_name,
            (SELECT COALESCE(sum(l.qty_ordered * l.unit_cost),0) FROM pos_po_lines l WHERE l.po_id = po.id) AS total
       FROM pos_purchase_orders po LEFT JOIN pos_suppliers s ON s.id = po.supplier_id JOIN pos_outlets o ON o.id = po.outlet_id
      WHERE po.tenant_id = $1 ${f} ORDER BY po.created_at DESC LIMIT 300`,
    params,
  );
  return rows;
}

async function savePo(tenantId, b, by, id = null) {
  const cur = id ? await getPo(tenantId, id) : null;
  if (id && !cur) throw httpError(404, 'Purchase order not found');
  if (cur && cur.status !== 'draft')
    throw httpError(409, 'Only draft purchase orders can be edited');
  const outletId = b.outlet_id ?? cur?.outlet_id;
  await checkOutlet(tenantId, outletId);
  const lines = (Array.isArray(b.lines) ? b.lines : cur?.lines || [])
    .filter((l) => isId(l.variant_id) && Number(l.qty_ordered) > 0)
    .map((l) => ({
      variant_id: l.variant_id,
      qty_ordered: qty3(l.qty_ordered),
      unit_cost: money(l.unit_cost),
    }));
  if (!lines.length) throw httpError(400, 'Add at least one product');
  return tx(async (client) => {
    let poId = id;
    if (!cur) {
      const { rows: n } = await client.query(
        `SELECT count(*)::int + 1 AS n FROM pos_purchase_orders WHERE tenant_id = $1`,
        [tenantId],
      );
      const { rows } = await client.query(
        `INSERT INTO pos_purchase_orders (tenant_id, number, supplier_id, outlet_id, notes, expected_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [
          tenantId,
          `PO-${String(n[0].n).padStart(5, '0')}`,
          isId(b.supplier_id) ? b.supplier_id : null,
          outletId,
          str(b.notes, 2000),
          /^\d{4}-\d{2}-\d{2}$/.test(b.expected_at || '')
            ? b.expected_at
            : null,
          by,
        ],
      );
      poId = rows[0].id;
    } else {
      await client.query(
        `UPDATE pos_purchase_orders SET supplier_id = $3, outlet_id = $4, notes = $5, expected_at = $6, updated_at = NOW()
          WHERE tenant_id = $1 AND id = $2`,
        [
          tenantId,
          id,
          isId(b.supplier_id ?? cur.supplier_id)
            ? (b.supplier_id ?? cur.supplier_id)
            : null,
          outletId,
          str(b.notes ?? cur.notes, 2000),
          /^\d{4}-\d{2}-\d{2}$/.test(b.expected_at || '')
            ? b.expected_at
            : cur.expected_at,
        ],
      );
      await client.query(`DELETE FROM pos_po_lines WHERE po_id = $1`, [id]);
    }
    for (const l of lines) {
      await checkVariant(client, tenantId, l.variant_id);
      await client.query(
        `INSERT INTO pos_po_lines (po_id, variant_id, qty_ordered, unit_cost) VALUES ($1,$2,$3,$4)`,
        [poId, l.variant_id, l.qty_ordered, l.unit_cost],
      );
    }
    return poId;
  }).then((poId) => getPo(tenantId, poId));
}

async function setPoStatus(tenantId, id, status) {
  const po = await getPo(tenantId, id);
  if (!po) throw httpError(404, 'Purchase order not found');
  const allowed = { ordered: ['draft'], cancelled: ['draft', 'ordered'] };
  if (!allowed[status]?.includes(po.status))
    throw httpError(409, `A ${po.status} order cannot be marked ${status}`);
  await pool.query(
    `UPDATE pos_purchase_orders SET status = $3, updated_at = NOW() WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id, status],
  );
  return getPo(tenantId, id);
}

/** Receives some or all of a purchase order (lines: [{ line_id, qty, batch_no, expiry_date, serials }]). */
async function receivePo(tenantId, id, lines, by) {
  const po = await getPo(tenantId, id);
  if (!po) throw httpError(404, 'Purchase order not found');
  if (!['ordered', 'partial', 'draft'].includes(po.status))
    throw httpError(409, 'This order is closed');
  const byId = new Map(po.lines.map((l) => [l.id, l]));
  await tx(async (client) => {
    for (const r of lines || []) {
      const l = byId.get(r.line_id);
      if (!l || !(Number(r.qty) > 0)) continue;
      await receiveLine(
        client,
        tenantId,
        po.outlet_id,
        { ...r, variant_id: l.variant_id, unit_cost: l.unit_cost },
        { reason: 'receive', refId: po.id, by, note: po.number },
      );
      await client.query(
        `UPDATE pos_po_lines SET qty_received = qty_received + $2 WHERE id = $1`,
        [l.id, qty3(r.qty)],
      );
    }
    const { rows } = await client.query(
      `SELECT bool_and(qty_received >= qty_ordered) AS done, bool_or(qty_received > 0) AS any FROM pos_po_lines WHERE po_id = $1`,
      [po.id],
    );
    await client.query(
      `UPDATE pos_purchase_orders SET status = $2, updated_at = NOW() WHERE id = $1`,
      [po.id, rows[0].done ? 'received' : rows[0].any ? 'partial' : po.status],
    );
  });
  return getPo(tenantId, id);
}

// ── Transfers ────────────────────────────────────────────────────────────────
/** Moves stock between outlets. Batches move with their batch numbers and expiry. */
async function transfer(tenantId, b, by) {
  const from = await checkOutlet(tenantId, b.from_outlet_id);
  const to = await checkOutlet(tenantId, b.to_outlet_id);
  if (from.id === to.id) throw httpError(400, 'Choose two different outlets');
  const lines = (b.lines || []).filter(
    (l) => isId(l.variant_id) && Number(l.qty) > 0,
  );
  if (!lines.length) throw httpError(400, 'Add at least one product');
  return tx(async (client) => {
    const { rows: t } = await client.query(
      `INSERT INTO pos_transfers (tenant_id, from_outlet_id, to_outlet_id, notes, lines, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tenantId, from.id, to.id, str(b.notes, 1000), JSON.stringify(lines), by],
    );
    const refId = t[0].id;
    for (const l of lines) {
      const v = await checkVariant(client, tenantId, l.variant_id);
      const qty = qty3(l.qty);
      if (v.track_serials)
        throw httpError(
          400,
          `${v.name}: transfer serial-numbered items one by one (not supported yet)`,
        );
      if (v.track_batches) {
        const { rows: bs } = await client.query(
          `SELECT * FROM pos_batches WHERE variant_id = $1 AND outlet_id = $2 AND quantity > 0
            ORDER BY expiry_date NULLS LAST FOR UPDATE`,
          [v.id, from.id],
        );
        let need = qty;
        for (const bt of bs) {
          if (need <= 0) break;
          const take = Math.min(need, Number(bt.quantity));
          const { rows: nb } = await client.query(
            `INSERT INTO pos_batches (tenant_id, variant_id, outlet_id, batch_no, expiry_date, quantity, cost)
             VALUES ($1,$2,$3,$4,$5,0,$6) RETURNING id`,
            [tenantId, v.id, to.id, bt.batch_no, bt.expiry_date, bt.cost],
          );
          await move(client, {
            tenantId,
            variantId: v.id,
            outletId: from.id,
            batchId: bt.id,
            qty: -take,
            reason: 'transfer_out',
            refId,
            by,
            note: `To ${to.name}`,
          });
          await move(client, {
            tenantId,
            variantId: v.id,
            outletId: to.id,
            batchId: nb[0].id,
            qty: take,
            reason: 'transfer_in',
            refId,
            by,
            note: `From ${from.name}`,
          });
          need = qty3(need - take);
        }
        if (need > 0)
          throw httpError(409, `Not enough ${v.name} in ${from.name}`);
      } else {
        await move(client, {
          tenantId,
          variantId: v.id,
          outletId: from.id,
          qty: -qty,
          reason: 'transfer_out',
          refId,
          by,
          note: `To ${to.name}`,
        });
        await move(client, {
          tenantId,
          variantId: v.id,
          outletId: to.id,
          qty,
          reason: 'transfer_in',
          refId,
          by,
          note: `From ${from.name}`,
        });
      }
    }
    return { id: refId };
  });
}

async function stockValue(tenantId, outletId) {
  const params = [tenantId];
  let f = '';
  if (isId(outletId)) {
    params.push(outletId);
    f = 'AND s.outlet_id = $2';
  }
  const { rows } = await pool.query(
    `SELECT COALESCE(sum(s.quantity * v.cost),0)::bigint AS at_cost, COALESCE(sum(s.quantity * v.price),0)::bigint AS at_price,
            count(*) FILTER (WHERE s.quantity > 0)::int AS lines
       FROM pos_stock s JOIN pos_variants v ON v.id = s.variant_id WHERE s.tenant_id = $1 ${f}`,
    params,
  );
  return rows[0];
}

module.exports = {
  move,
  tx,
  receive,
  receiveLine,
  adjust,
  levels,
  batches,
  serials,
  history,
  listSuppliers,
  saveSupplier,
  listPos,
  getPo,
  savePo,
  setPoStatus,
  receivePo,
  transfer,
  stockValue,
};
