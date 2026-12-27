'use strict';

/**
 * pos/catalog.js — settings, outlets, registers, staff, categories, products
 * and variants, and barcode lookup.
 */

const { pool } = require('../lib/db');
const { parseScaleBarcode } = require('./pricing');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const money = (v) => Math.max(0, Math.round(Number(v) || 0));
const str = (v, n = 200) =>
  String(v ?? '')
    .trim()
    .slice(0, n);

// ── Settings ─────────────────────────────────────────────────────────────────
async function getSettings(tenantId) {
  const { rows } = await pool.query(
    `SELECT * FROM pos_settings WHERE tenant_id = $1`,
    [tenantId],
  );
  return (
    rows[0] || {
      currency: 'pkr',
      rounding_step: 0,
      scale_prefixes: '20,21,22,23,24,25,26,27,28,29',
      scale_item_digits: 5,
      scale_mode: 'weight',
      allow_negative_stock: true,
      receipt_note: '',
    }
  );
}

async function saveSettings(tenantId, b = {}) {
  const cur = await getSettings(tenantId);
  const next = {
    currency: /^[a-z]{3}$/i.test(b.currency || '')
      ? b.currency.toLowerCase()
      : cur.currency,
    rounding_step:
      b.rounding_step !== undefined
        ? Math.min(100000, money(b.rounding_step))
        : cur.rounding_step,
    scale_prefixes:
      b.scale_prefixes !== undefined
        ? str(b.scale_prefixes, 60)
        : cur.scale_prefixes,
    scale_item_digits:
      b.scale_item_digits !== undefined
        ? Math.min(7, Math.max(4, Number(b.scale_item_digits) || 5))
        : cur.scale_item_digits,
    scale_mode:
      b.scale_mode === 'price'
        ? 'price'
        : b.scale_mode === 'weight'
          ? 'weight'
          : cur.scale_mode,
    allow_negative_stock:
      b.allow_negative_stock !== undefined
        ? Boolean(b.allow_negative_stock)
        : cur.allow_negative_stock,
    receipt_note:
      b.receipt_note !== undefined
        ? str(b.receipt_note, 500)
        : cur.receipt_note,
  };
  await pool.query(
    `INSERT INTO pos_settings (tenant_id, currency, rounding_step, scale_prefixes, scale_item_digits, scale_mode,
       allow_negative_stock, receipt_note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (tenant_id) DO UPDATE SET currency=$2, rounding_step=$3, scale_prefixes=$4, scale_item_digits=$5,
       scale_mode=$6, allow_negative_stock=$7, receipt_note=$8, updated_at=NOW()`,
    [tenantId, ...Object.values(next)],
  );
  return next;
}

// ── Outlets, registers, staff ────────────────────────────────────────────────
const KINDS = [
  'retail',
  'grocery',
  'pharmacy',
  'restaurant',
  'mall_unit',
  'warehouse',
];

async function listOutlets(tenantId) {
  const { rows } = await pool.query(
    `SELECT o.*,
       COALESCE((SELECT json_agg(r ORDER BY r.name) FROM pos_registers r WHERE r.outlet_id = o.id), '[]') AS registers,
       COALESCE((SELECT json_agg(json_build_object('agent_id', s.agent_id, 'role', s.role)) FROM pos_outlet_staff s
                  WHERE s.outlet_id = o.id), '[]') AS staff
     FROM pos_outlets o WHERE o.tenant_id = $1 ORDER BY o.created_at`,
    [tenantId],
  );
  return rows;
}

async function outlet(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT * FROM pos_outlets WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function saveOutlet(tenantId, b, id = null) {
  const cur = id ? await outlet(tenantId, id) : null;
  if (id && !cur) throw httpError(404, 'Outlet not found');
  const name = str(b.name ?? cur?.name, 120);
  if (!name) throw httpError(400, 'Outlet name is required');
  const code = str(
    b.code ??
      cur?.code ??
      name
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 4)
        .toUpperCase(),
    10,
  )
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  if (!code)
    throw httpError(
      400,
      'Outlet code is required (letters and numbers, used in receipt numbers)',
    );
  const f = {
    name,
    code,
    kind: KINDS.includes(b.kind) ? b.kind : cur?.kind || 'retail',
    address: str(b.address ?? cur?.address, 400),
    phone: str(b.phone ?? cur?.phone, 40),
    tax_number: str(b.tax_number ?? cur?.tax_number, 60),
    tax_inclusive:
      b.tax_inclusive !== undefined
        ? Boolean(b.tax_inclusive)
        : cur
          ? cur.tax_inclusive
          : true,
    receipt_header: str(b.receipt_header ?? cur?.receipt_header, 400),
    receipt_footer: str(
      b.receipt_footer ??
        cur?.receipt_footer ??
        'Thank you for shopping with us!',
      400,
    ),
    active:
      b.active !== undefined ? Boolean(b.active) : cur ? cur.active : true,
  };
  try {
    if (cur) {
      const keys = Object.keys(f);
      await pool.query(
        `UPDATE pos_outlets SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, ...Object.values(f)],
      );
    } else {
      const keys = Object.keys(f);
      const { rows } = await pool.query(
        `INSERT INTO pos_outlets (tenant_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
        [tenantId, ...Object.values(f)],
      );
      id = rows[0].id;
      await pool.query(
        `INSERT INTO pos_registers (tenant_id, outlet_id, name) VALUES ($1, $2, 'Till 1')`,
        [tenantId, id],
      );
    }
  } catch (err) {
    if (err.code === '23505')
      throw httpError(409, `Another outlet already uses the code ${code}`);
    throw err;
  }
  return outlet(tenantId, id);
}

async function addRegister(tenantId, outletId, name) {
  if (!(await outlet(tenantId, outletId)))
    throw httpError(404, 'Outlet not found');
  const { rows } = await pool.query(
    `INSERT INTO pos_registers (tenant_id, outlet_id, name) VALUES ($1,$2,$3) RETURNING *`,
    [tenantId, outletId, str(name, 60) || 'Till'],
  );
  return rows[0];
}

async function setStaff(tenantId, outletId, staff) {
  if (!(await outlet(tenantId, outletId)))
    throw httpError(404, 'Outlet not found');
  const list = (Array.isArray(staff) ? staff : []).filter((s) =>
    isId(s.agent_id),
  );
  const { rows } = await pool.query(
    `SELECT id FROM agents WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, list.map((s) => s.agent_id)],
  );
  const ok = new Set(rows.map((r) => r.id));
  await pool.query(`DELETE FROM pos_outlet_staff WHERE outlet_id = $1`, [
    outletId,
  ]);
  for (const s of list.filter((x) => ok.has(x.agent_id)))
    await pool.query(
      `INSERT INTO pos_outlet_staff (outlet_id, agent_id, role) VALUES ($1,$2,$3)`,
      [outletId, s.agent_id, s.role === 'manager' ? 'manager' : 'cashier'],
    );
}

/**
 * Outlets a user may sell in. Admins and supervisors: all. Others: the outlets
 * they are staff of; if no outlet lists any staff, everyone may use all outlets.
 */
async function outletsFor(tenantId, agent) {
  const all = (await listOutlets(tenantId)).filter((o) => o.active);
  if (['admin', 'supervisor'].includes(agent.role) || agent.workspaceOverride)
    return all;
  const anyStaff = all.some((o) => o.staff.length);
  if (!anyStaff) return all;
  return all.filter((o) => o.staff.some((s) => s.agent_id === agent.id));
}

/** True when the user manages this outlet (admin, supervisor or outlet manager). */
async function canManage(tenantId, agent, outletId) {
  if (['admin', 'supervisor'].includes(agent.role) || agent.workspaceOverride)
    return true;
  if (!isId(outletId)) return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM pos_outlet_staff WHERE outlet_id = $1 AND agent_id = $2 AND role = 'manager'`,
    [outletId, agent.id],
  );
  return rows.length > 0;
}

// ── Categories ───────────────────────────────────────────────────────────────
async function listCategories(tenantId) {
  const { rows } = await pool.query(
    `SELECT * FROM pos_categories WHERE tenant_id = $1 ORDER BY name`,
    [tenantId],
  );
  return rows;
}

async function saveCategory(tenantId, b, id = null) {
  const name = str(b.name, 80);
  if (!name) throw httpError(400, 'Category name is required');
  try {
    if (id) {
      await pool.query(
        `UPDATE pos_categories SET name = $3, parent_id = $4 WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, name, isId(b.parent_id) ? b.parent_id : null],
      );
      return { id, name };
    }
    const { rows } = await pool.query(
      `INSERT INTO pos_categories (tenant_id, name, parent_id) VALUES ($1,$2,$3) RETURNING *`,
      [tenantId, name, isId(b.parent_id) ? b.parent_id : null],
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505')
      throw httpError(409, 'A category with this name already exists');
    throw err;
  }
}

async function categoryByName(client, tenantId, name) {
  const n = str(name, 80);
  if (!n) return null;
  const { rows } = await client.query(
    `INSERT INTO pos_categories (tenant_id, name) VALUES ($1,$2)
     ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [tenantId, n],
  );
  return rows[0].id;
}

// ── Products ─────────────────────────────────────────────────────────────────
const UNITS = [
  'pcs',
  'kg',
  'g',
  'l',
  'ml',
  'm',
  'box',
  'pack',
  'dozen',
  'strip',
  'tablet',
  'bottle',
];

function cleanProduct(b, cur = {}) {
  const name = str(b.name ?? cur.name, 200);
  if (!name) throw httpError(400, 'Product name is required');
  const soldByWeight =
    b.sold_by_weight !== undefined
      ? Boolean(b.sold_by_weight)
      : Boolean(cur.sold_by_weight);
  const scale =
    b.scale_code !== undefined
      ? str(b.scale_code, 7).replace(/\D/g, '') || null
      : (cur.scale_code ?? null);
  return {
    name,
    category_id:
      b.category_id !== undefined
        ? isId(b.category_id)
          ? b.category_id
          : null
        : (cur.category_id ?? null),
    brand: str(b.brand ?? cur.brand, 80),
    description: str(b.description ?? cur.description, 2000),
    unit: UNITS.includes(b.unit)
      ? b.unit
      : cur.unit || (soldByWeight ? 'kg' : 'pcs'),
    sold_by_weight: soldByWeight,
    scale_code: scale,
    track_stock:
      b.track_stock !== undefined
        ? Boolean(b.track_stock)
        : (cur.track_stock ?? true),
    track_batches:
      b.track_batches !== undefined
        ? Boolean(b.track_batches)
        : Boolean(cur.track_batches),
    track_serials:
      b.track_serials !== undefined
        ? Boolean(b.track_serials)
        : Boolean(cur.track_serials),
    prescription_required:
      b.prescription_required !== undefined
        ? Boolean(b.prescription_required)
        : Boolean(cur.prescription_required),
    generic_name: str(b.generic_name ?? cur.generic_name, 200),
    tax_rate: Math.min(
      100,
      Math.max(0, Number(b.tax_rate ?? cur.tax_rate) || 0),
    ),
    reorder_level: Math.max(
      0,
      Number(b.reorder_level ?? cur.reorder_level) || 0,
    ),
    warranty_months: Math.min(
      240,
      Math.max(0, Number(b.warranty_months ?? cur.warranty_months) || 0),
    ),
    active: b.active !== undefined ? Boolean(b.active) : (cur.active ?? true),
  };
}

function cleanVariants(list, fallbackPrice = 0) {
  const arr =
    Array.isArray(list) && list.length
      ? list
      : [{ name: '', price: fallbackPrice }];
  const seen = new Set();
  return arr.slice(0, 200).map((v) => {
    const barcode = str(v.barcode, 64).replace(/\s/g, '') || null;
    if (barcode) {
      if (seen.has(barcode))
        throw httpError(400, `Barcode ${barcode} is used twice`);
      seen.add(barcode);
    }
    return {
      id: isId(v.id) ? v.id : null,
      name: str(v.name, 120),
      sku: str(v.sku, 64),
      barcode,
      price: money(v.price),
      cost: money(v.cost),
      active: v.active !== undefined ? Boolean(v.active) : true,
    };
  });
}

async function productWithVariants(tenantId, id) {
  if (!isId(id)) return null;
  const { rows } = await pool.query(
    `SELECT p.*, c.name AS category_name,
       COALESCE((SELECT json_agg(json_build_object('id', v.id, 'name', v.name, 'sku', v.sku, 'barcode', v.barcode,
          'price', v.price, 'cost', v.cost, 'active', v.active,
          'stock', COALESCE((SELECT json_object_agg(s.outlet_id, s.quantity) FROM pos_stock s WHERE s.variant_id = v.id), '{}'))
          ORDER BY v.name) FROM pos_variants v WHERE v.product_id = p.id), '[]') AS variants
     FROM pos_products p LEFT JOIN pos_categories c ON c.id = p.category_id
     WHERE p.tenant_id = $1 AND p.id = $2`,
    [tenantId, id],
  );
  return rows[0] || null;
}

async function saveProduct(tenantId, b, id = null) {
  const cur = id ? await productWithVariants(tenantId, id) : null;
  if (id && !cur) throw httpError(404, 'Product not found');
  const p = cleanProduct(b, cur || {});
  const variants =
    b.variants !== undefined || !cur
      ? cleanVariants(b.variants, b.price)
      : null;
  if (p.track_batches && p.track_serials)
    throw httpError(
      400,
      'A product can track batches or serial numbers, not both',
    );
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const keys = Object.keys(p);
    if (cur) {
      await client.query(
        `UPDATE pos_products SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = NOW()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, ...Object.values(p)],
      );
    } else {
      const { rows } = await client.query(
        `INSERT INTO pos_products (tenant_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
        [tenantId, ...Object.values(p)],
      );
      id = rows[0].id;
    }
    if (variants) {
      const keep = variants.filter((v) => v.id).map((v) => v.id);
      // Variants with sales or stock history are deactivated, not deleted.
      await client.query(
        `UPDATE pos_variants SET active = false WHERE product_id = $1 AND NOT (id = ANY($2::uuid[]))`,
        [id, keep],
      );
      for (const v of variants) {
        if (v.id) {
          await client.query(
            `UPDATE pos_variants SET name=$3, sku=$4, barcode=$5, price=$6, cost=$7, active=$8
             WHERE product_id = $1 AND id = $2`,
            [id, v.id, v.name, v.sku, v.barcode, v.price, v.cost, v.active],
          );
        } else {
          await client.query(
            `INSERT INTO pos_variants (tenant_id, product_id, name, sku, barcode, price, cost, active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [tenantId, id, v.name, v.sku, v.barcode, v.price, v.cost, v.active],
          );
        }
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505')
      throw httpError(
        409,
        /scale/.test(err.constraint || '')
          ? 'Another product uses this scale code'
          : 'Another product already uses this barcode',
      );
    throw err;
  } finally {
    client.release();
  }
  return productWithVariants(tenantId, id);
}

/**
 * Product search for the back office and the till.
 * opts: { q, categoryId, outletId, lowStock, limit, offset, activeOnly }
 */
async function searchProducts(tenantId, opts = {}) {
  const params = [tenantId];
  const where = ['p.tenant_id = $1'];
  if (opts.activeOnly) where.push('p.active = true');
  if (opts.q) {
    params.push(`%${String(opts.q).toLowerCase()}%`);
    params.push(String(opts.q).trim());
    where.push(`(lower(p.name) LIKE $${params.length - 1} OR lower(p.generic_name) LIKE $${params.length - 1}
      OR lower(p.brand) LIKE $${params.length - 1}
      OR EXISTS (SELECT 1 FROM pos_variants v WHERE v.product_id = p.id AND (v.barcode = $${params.length} OR lower(v.sku) = lower($${params.length}))))`);
  }
  if (isId(opts.categoryId)) {
    params.push(opts.categoryId);
    where.push(`p.category_id = $${params.length}`);
  }
  let stockExpr = `(SELECT COALESCE(sum(s.quantity),0) FROM pos_stock s JOIN pos_variants v ON v.id = s.variant_id WHERE v.product_id = p.id)`;
  if (isId(opts.outletId)) {
    params.push(opts.outletId);
    stockExpr = `(SELECT COALESCE(sum(s.quantity),0) FROM pos_stock s JOIN pos_variants v ON v.id = s.variant_id
                   WHERE v.product_id = p.id AND s.outlet_id = $${params.length})`;
  }
  if (opts.lowStock)
    where.push(`p.track_stock AND ${stockExpr} <= p.reorder_level`);
  params.push(
    Math.min(500, Number(opts.limit) || 100),
    Math.max(0, Number(opts.offset) || 0),
  );
  const { rows } = await pool.query(
    `SELECT p.id, p.name, p.brand, p.unit, p.sold_by_weight, p.track_stock, p.track_batches, p.track_serials,
            p.prescription_required, p.generic_name, p.tax_rate, p.reorder_level, p.active, p.category_id,
            c.name AS category_name, ${stockExpr} AS stock,
            COALESCE((SELECT json_agg(json_build_object('id', v.id, 'name', v.name, 'sku', v.sku, 'barcode', v.barcode,
               'price', v.price, 'cost', v.cost) ORDER BY v.name) FROM pos_variants v WHERE v.product_id = p.id AND v.active), '[]') AS variants
       FROM pos_products p LEFT JOIN pos_categories c ON c.id = p.category_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.name LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows;
}

const VARIANT_SELECT = `SELECT v.id AS variant_id, v.name AS variant_name, v.sku, v.barcode, v.price, v.cost,
    p.id AS product_id, p.name, p.unit, p.sold_by_weight, p.track_stock, p.track_batches, p.track_serials,
    p.prescription_required, p.tax_rate, p.category_id, p.warranty_months
  FROM pos_variants v JOIN pos_products p ON p.id = v.product_id`;

/**
 * Finds what a scanned code refers to: a variant barcode, a SKU, or a scale
 * label (price- or weight-embedded EAN-13). Returns { item, qty?, price? } or null.
 */
async function lookupCode(tenantId, code) {
  const c = String(code || '').trim();
  if (!c) return null;
  const { rows } = await pool.query(
    `${VARIANT_SELECT} WHERE v.tenant_id = $1 AND v.active AND p.active AND (v.barcode = $2 OR lower(v.sku) = lower($2))
     ORDER BY (v.barcode = $2) DESC LIMIT 1`,
    [tenantId, c],
  );
  if (rows[0]) return { item: rows[0] };
  const s = await getSettings(tenantId);
  const parsed = parseScaleBarcode(c, {
    prefixes: String(s.scale_prefixes)
      .split(',')
      .map((x) => x.trim()),
    itemDigits: s.scale_item_digits,
    mode: s.scale_mode,
  });
  if (!parsed) return null;
  const { rows: scaled } = await pool.query(
    `${VARIANT_SELECT} WHERE v.tenant_id = $1 AND v.active AND p.active AND p.scale_code IN ($2, ltrim($2, '0'))
     ORDER BY v.name LIMIT 1`,
    [tenantId, parsed.itemCode],
  );
  if (!scaled[0]) return null;
  const item = scaled[0];
  if (parsed.weight != null) return { item, qty: parsed.weight };
  // Price-embedded label: work out the quantity from the printed price.
  const qty =
    item.price > 0 ? Math.round((parsed.price / item.price) * 1000) / 1000 : 1;
  return { item, qty, price_override: item.price > 0 ? null : parsed.price };
}

async function variantsByIds(tenantId, ids) {
  const { rows } = await pool.query(
    `${VARIANT_SELECT} WHERE v.tenant_id = $1 AND v.id = ANY($2::uuid[])`,
    [tenantId, ids],
  );
  return new Map(rows.map((r) => [r.variant_id, r]));
}

/** Imports products from CSV rows: name, category, barcode, sku, price, cost, tax_rate, unit, stock. */
async function importProducts(tenantId, outletId, rows, by) {
  if (!Array.isArray(rows) || !rows.length)
    throw httpError(400, 'No rows to import');
  if (rows.length > 5000)
    throw httpError(400, 'Import at most 5,000 products at a time');
  const out = isId(outletId) ? await outlet(tenantId, outletId) : null;
  let created = 0;
  let updated = 0;
  const errors = [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [i, r] of rows.entries()) {
      const name = str(r.name, 200);
      if (!name) {
        errors.push(`Row ${i + 2}: no name`);
        continue;
      }
      const barcode = str(r.barcode, 64).replace(/\s/g, '') || null;
      const price =
        Math.round(
          Number(String(r.price ?? '').replace(/[^\d.]/g, '')) * 100,
        ) || 0;
      const cost =
        Math.round(Number(String(r.cost ?? '').replace(/[^\d.]/g, '')) * 100) ||
        0;
      const categoryId = await categoryByName(client, tenantId, r.category);
      const existing = barcode
        ? (
            await client.query(
              `SELECT id, product_id FROM pos_variants WHERE tenant_id = $1 AND barcode = $2`,
              [tenantId, barcode],
            )
          ).rows[0]
        : null;
      let variantId;
      if (existing) {
        await client.query(
          `UPDATE pos_variants SET price = $2, cost = $3, sku = COALESCE(NULLIF($4,''), sku) WHERE id = $1`,
          [existing.id, price, cost, str(r.sku, 64)],
        );
        await client.query(
          `UPDATE pos_products SET name = $2, category_id = COALESCE($3, category_id), updated_at = NOW() WHERE id = $1`,
          [existing.product_id, name, categoryId],
        );
        variantId = existing.id;
        updated++;
      } else {
        const unit = UNITS.includes(String(r.unit || '').toLowerCase())
          ? String(r.unit).toLowerCase()
          : 'pcs';
        const { rows: p } = await client.query(
          `INSERT INTO pos_products (tenant_id, name, category_id, unit, sold_by_weight, tax_rate, brand)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [
            tenantId,
            name,
            categoryId,
            unit,
            ['kg', 'g', 'l', 'ml'].includes(unit),
            Math.min(100, Number(r.tax_rate) || 0),
            str(r.brand, 80),
          ],
        );
        const { rows: v } = await client.query(
          `INSERT INTO pos_variants (tenant_id, product_id, sku, barcode, price, cost) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [tenantId, p[0].id, str(r.sku, 64), barcode, price, cost],
        );
        variantId = v[0].id;
        created++;
      }
      const qty = Number(r.stock);
      if (out && Number.isFinite(qty) && String(r.stock ?? '').trim() !== '') {
        const { rows: cur } = await client.query(
          `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND outlet_id = $2`,
          [variantId, out.id],
        );
        const diff = qty - Number(cur[0]?.quantity || 0);
        if (diff) {
          await client.query(
            `INSERT INTO pos_stock (variant_id, outlet_id, tenant_id, quantity) VALUES ($1,$2,$3,$4)
             ON CONFLICT (variant_id, outlet_id) DO UPDATE SET quantity = pos_stock.quantity + $4`,
            [variantId, out.id, tenantId, diff],
          );
          await client.query(
            `INSERT INTO pos_stock_moves (tenant_id, variant_id, outlet_id, qty, reason, note, by_email)
             VALUES ($1,$2,$3,$4,'opening','CSV import',$5)`,
            [tenantId, variantId, out.id, diff, by],
          );
        }
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { created, updated, errors: errors.slice(0, 50) };
}

module.exports = {
  cleanProduct,
  cleanVariants,
  httpError,
  isId,
  money,
  str,
  getSettings,
  saveSettings,
  listOutlets,
  outlet,
  saveOutlet,
  addRegister,
  setStaff,
  outletsFor,
  canManage,
  listCategories,
  saveCategory,
  productWithVariants,
  saveProduct,
  searchProducts,
  lookupCode,
  variantsByIds,
  importProducts,
  UNITS,
};
