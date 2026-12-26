'use strict';

/**
 * pos/routes.js — /api/pos (signed in, permission "pos").
 * Selling: everyone with the permission, in the outlets they work in.
 * Back office (products, stock, purchasing, promotions, reports, refunds,
 * settings): admins, supervisors and outlet managers.
 *
 * Public: GET /api/pos/r/:token — a digital receipt page (shareable by SMS / WhatsApp).
 */

const express = require('express');
const {
  requireAuth,
  requirePermissionByMethod,
  applyWorkspaceOverride,
} = require('../middleware/auth');
const { pool } = require('../lib/db');
const { publicAppUrl } = require('../lib/env');
const { ensureSchema } = require('./schema');
const c = require('./catalog');
const st = require('./stock');
const sales = require('./sales');
const { receiptHtml } = require('./receipt');

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) =>
    err.status && err.status < 500
      ? res.status(err.status).json({ error: err.message })
      : next(err),
  );
const T = (req) => req.agent.tenantId;
const by = (req) => req.agent.email;
const ready = wrap(async (_req, _res, next) => {
  await ensureSchema();
  next();
});

// ── Public receipt ───────────────────────────────────────────────────────────
const publicRouter = express.Router();
publicRouter.get(
  '/r/:token',
  ready,
  wrap(async (req, res) => {
    const sale = await sales.receiptByToken(req.params.token);
    if (!sale)
      return res
        .status(404)
        .type('html')
        .send('<p style="font-family:sans-serif">Receipt not found.</p>');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'",
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.type('html').send(receiptHtml(sale));
  }),
);

// ── Signed in ────────────────────────────────────────────────────────────────
const router = express.Router();
router.use(
  requireAuth,
  applyWorkspaceOverride,
  requirePermissionByMethod('pos'),
  ready,
);
router.param('id', (_req, res, next, id) =>
  c.isId(id) ? next() : res.status(404).json({ error: 'Not found' }),
);

/** Admins and supervisors, or a manager of the given (or any) outlet. */
const manager = (outletOf = () => null) =>
  wrap(async (req, res, next) => {
    const outletId = outletOf(req);
    if (await c.canManage(T(req), req.agent, outletId)) return next();
    if (!outletId) {
      const { rows } = await pool.query(
        `SELECT 1 FROM pos_outlet_staff s JOIN pos_outlets o ON o.id = s.outlet_id
          WHERE o.tenant_id = $1 AND s.agent_id = $2 AND s.role = 'manager' LIMIT 1`,
        [T(req), req.agent.id],
      );
      if (rows.length) return next();
    }
    return res.status(403).json({ error: 'This needs a manager.' });
  });
const admin = (req, res, next) =>
  ['admin', 'supervisor'].includes(req.agent.role) ||
  req.agent.workspaceOverride
    ? next()
    : res
        .status(403)
        .json({ error: 'Only admins and supervisors can do this.' });

/** Rejects a sale or till action in an outlet the user does not work in. */
async function assertOutlet(req, outletId) {
  const mine = await c.outletsFor(T(req), req.agent);
  if (!mine.some((o) => o.id === outletId))
    throw c.httpError(403, 'You do not work in this outlet');
}

router.get(
  '/bootstrap',
  wrap(async (req, res) => {
    const outlets = await c.outletsFor(T(req), req.agent);
    const managerOf = [];
    for (const o of outlets)
      if (await c.canManage(T(req), req.agent, o.id)) managerOf.push(o.id);
    res.json({
      settings: await c.getSettings(T(req)),
      outlets,
      categories: await c.listCategories(T(req)),
      manager_of: managerOf,
      is_admin:
        ['admin', 'supervisor'].includes(req.agent.role) ||
        Boolean(req.agent.workspaceOverride),
      units: c.UNITS,
    });
  }),
);

router.get(
  '/settings',
  wrap(async (req, res) => res.json(await c.getSettings(T(req)))),
);
router.patch(
  '/settings',
  admin,
  wrap(async (req, res) => res.json(await c.saveSettings(T(req), req.body))),
);

// Outlets
router.get(
  '/outlets',
  wrap(async (req, res) => res.json(await c.listOutlets(T(req)))),
);
router.post(
  '/outlets',
  admin,
  wrap(async (req, res) =>
    res.status(201).json(await c.saveOutlet(T(req), req.body)),
  ),
);
router.patch(
  '/outlets/:id',
  manager((r) => r.params.id),
  wrap(async (req, res) =>
    res.json(await c.saveOutlet(T(req), req.body, req.params.id)),
  ),
);
router.post(
  '/outlets/:id/registers',
  manager((r) => r.params.id),
  wrap(async (req, res) =>
    res
      .status(201)
      .json(await c.addRegister(T(req), req.params.id, req.body?.name)),
  ),
);
router.put(
  '/outlets/:id/staff',
  admin,
  wrap(async (req, res) => {
    await c.setStaff(T(req), req.params.id, req.body?.staff);
    res.json(await c.listOutlets(T(req)));
  }),
);
router.get(
  '/team',
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, email, role FROM agents WHERE tenant_id = $1 AND is_active ORDER BY name`,
      [T(req)],
    );
    res.json(rows);
  }),
);

// Catalog
router.get(
  '/categories',
  wrap(async (req, res) => res.json(await c.listCategories(T(req)))),
);
router.post(
  '/categories',
  manager(),
  wrap(async (req, res) =>
    res.status(201).json(await c.saveCategory(T(req), req.body)),
  ),
);
router.patch(
  '/categories/:id',
  manager(),
  wrap(async (req, res) =>
    res.json(await c.saveCategory(T(req), req.body, req.params.id)),
  ),
);
router.get(
  '/products',
  wrap(async (req, res) =>
    res.json(
      await c.searchProducts(T(req), {
        q: req.query.q,
        categoryId: req.query.categoryId,
        outletId: req.query.outletId,
        lowStock: req.query.lowStock === '1',
        activeOnly: req.query.all !== '1',
        limit: req.query.limit,
        offset: req.query.offset,
      }),
    ),
  ),
);
router.post(
  '/products/import',
  manager((r) => r.body?.outlet_id),
  wrap(async (req, res) =>
    res.json(
      await c.importProducts(
        T(req),
        req.body?.outlet_id,
        req.body?.rows,
        by(req),
      ),
    ),
  ),
);
router.get(
  '/products/:id',
  wrap(async (req, res) => {
    const p = await c.productWithVariants(T(req), req.params.id);
    return p
      ? res.json(p)
      : res.status(404).json({ error: 'Product not found' });
  }),
);
router.post(
  '/products',
  manager(),
  wrap(async (req, res) =>
    res.status(201).json(await c.saveProduct(T(req), req.body)),
  ),
);
router.patch(
  '/products/:id',
  manager(),
  wrap(async (req, res) =>
    res.json(await c.saveProduct(T(req), req.body, req.params.id)),
  ),
);
router.get(
  '/lookup',
  wrap(async (req, res) => {
    const hit = await c.lookupCode(T(req), req.query.code);
    return hit
      ? res.json(hit)
      : res.status(404).json({ error: 'No product with this barcode' });
  }),
);

// Stock
router.get(
  '/stock',
  wrap(async (req, res) =>
    res.json(
      await st.levels(T(req), {
        outletId: req.query.outletId,
        q: req.query.q,
        lowOnly: req.query.low === '1',
      }),
    ),
  ),
);
router.get(
  '/stock/value',
  manager(),
  wrap(async (req, res) =>
    res.json(await st.stockValue(T(req), req.query.outletId)),
  ),
);
router.get(
  '/stock/batches',
  wrap(async (req, res) => res.json(await st.batches(T(req), req.query))),
);
router.get(
  '/stock/serials',
  wrap(async (req, res) => res.json(await st.serials(T(req), req.query))),
);
router.get(
  '/stock/history',
  manager(),
  wrap(async (req, res) => res.json(await st.history(T(req), req.query))),
);
router.post(
  '/stock/receive',
  manager((r) => r.body?.outlet_id),
  wrap(async (req, res) =>
    res.json(
      await st.receive(
        T(req),
        req.body?.outlet_id,
        req.body?.lines,
        by(req),
        req.body?.note,
      ),
    ),
  ),
);
router.post(
  '/stock/adjust',
  manager((r) => r.body?.outlet_id),
  wrap(async (req, res) =>
    res.json(await st.adjust(T(req), req.body?.outlet_id, req.body, by(req))),
  ),
);
router.post(
  '/stock/transfer',
  manager((r) => r.body?.from_outlet_id),
  wrap(async (req, res) =>
    res.json(await st.transfer(T(req), req.body, by(req))),
  ),
);

// Purchasing
router.get(
  '/suppliers',
  manager(),
  wrap(async (req, res) => res.json(await st.listSuppliers(T(req)))),
);
router.post(
  '/suppliers',
  manager(),
  wrap(async (req, res) =>
    res.status(201).json(await st.saveSupplier(T(req), req.body)),
  ),
);
router.patch(
  '/suppliers/:id',
  manager(),
  wrap(async (req, res) =>
    res.json(await st.saveSupplier(T(req), req.body, req.params.id)),
  ),
);
router.get(
  '/purchase-orders',
  manager(),
  wrap(async (req, res) => res.json(await st.listPos(T(req), req.query))),
);
router.post(
  '/purchase-orders',
  manager((r) => r.body?.outlet_id),
  wrap(async (req, res) =>
    res.status(201).json(await st.savePo(T(req), req.body, by(req))),
  ),
);
router.get(
  '/purchase-orders/:id',
  manager(),
  wrap(async (req, res) => {
    const po = await st.getPo(T(req), req.params.id);
    return po
      ? res.json(po)
      : res.status(404).json({ error: 'Purchase order not found' });
  }),
);
router.patch(
  '/purchase-orders/:id',
  manager(),
  wrap(async (req, res) =>
    res.json(await st.savePo(T(req), req.body, by(req), req.params.id)),
  ),
);
router.post(
  '/purchase-orders/:id/order',
  manager(),
  wrap(async (req, res) =>
    res.json(await st.setPoStatus(T(req), req.params.id, 'ordered')),
  ),
);
router.post(
  '/purchase-orders/:id/cancel',
  manager(),
  wrap(async (req, res) =>
    res.json(await st.setPoStatus(T(req), req.params.id, 'cancelled')),
  ),
);
router.post(
  '/purchase-orders/:id/receive',
  manager(),
  wrap(async (req, res) =>
    res.json(
      await st.receivePo(T(req), req.params.id, req.body?.lines, by(req)),
    ),
  ),
);

// Promotions
router.get(
  '/promotions',
  wrap(async (req, res) => res.json(await sales.listPromotions(T(req)))),
);
router.post(
  '/promotions',
  manager(),
  wrap(async (req, res) =>
    res.status(201).json(await sales.savePromotion(T(req), req.body)),
  ),
);
router.patch(
  '/promotions/:id',
  manager(),
  wrap(async (req, res) =>
    res.json(await sales.savePromotion(T(req), req.body, req.params.id)),
  ),
);

// Shifts
router.get(
  '/shifts/current',
  wrap(async (req, res) => {
    const s = await sales.currentShift(T(req), req.query.registerId);
    return res.json(s ? await sales.shiftReport(T(req), s.id) : null);
  }),
);
router.post(
  '/shifts/open',
  wrap(async (req, res) => {
    const r = await sales.register(T(req), req.body?.register_id);
    if (!r) return res.status(404).json({ error: 'Till not found' });
    await assertOutlet(req, r.outlet_id);
    return res
      .status(201)
      .json(
        await sales.openShift(T(req), r.id, req.body?.opening_float, by(req)),
      );
  }),
);
router.post(
  '/shifts/:id/cash',
  wrap(async (req, res) =>
    res.json(await sales.cashMove(T(req), req.params.id, req.body, by(req))),
  ),
);
router.get(
  '/shifts/:id/report',
  wrap(async (req, res) =>
    res.json(await sales.shiftReport(T(req), req.params.id)),
  ),
);
router.post(
  '/shifts/:id/close',
  wrap(async (req, res) =>
    res.json(
      await sales.closeShift(
        T(req),
        req.params.id,
        req.body?.counted_cash,
        req.body?.notes,
        by(req),
      ),
    ),
  ),
);
router.get(
  '/shifts',
  manager(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT sh.*, r.name AS register_name, o.name AS outlet_name FROM pos_shifts sh
         JOIN pos_registers r ON r.id = sh.register_id JOIN pos_outlets o ON o.id = sh.outlet_id
        WHERE sh.tenant_id = $1 ORDER BY sh.opened_at DESC LIMIT 200`,
      [T(req)],
    );
    res.json(rows);
  }),
);

// Selling
router.post(
  '/quote',
  wrap(async (req, res) => {
    await assertOutlet(req, req.body?.outlet_id);
    const manage = await c.canManage(T(req), req.agent, req.body?.outlet_id);
    const q = await sales.quote(T(req), req.body?.outlet_id, req.body, {
      manager: manage,
    });
    res.json({
      lines: q.lines,
      subtotal: q.subtotal,
      discount: q.discount,
      tax: q.tax,
      rounding: q.rounding,
      total: q.total,
    });
  }),
);
router.post(
  '/checkout',
  wrap(async (req, res) => {
    await assertOutlet(req, req.body?.outlet_id);
    const sale = await sales.checkout(T(req), req.agent, req.body || {});
    res.status(201).json({
      ...sale,
      receipt_url: `${publicAppUrl(req)}/api/pos/r/${sale.receipt_token}`,
    });
  }),
);
router.post(
  '/hold',
  wrap(async (req, res) => {
    await assertOutlet(req, req.body?.outlet_id);
    res
      .status(201)
      .json(await sales.holdCart(T(req), req.agent, req.body || {}));
  }),
);
router.get(
  '/held',
  wrap(async (req, res) =>
    res.json(await sales.heldCarts(T(req), req.query.outletId)),
  ),
);
router.delete(
  '/held/:id',
  wrap(async (req, res) => {
    await sales.deleteHeld(T(req), req.params.id);
    res.json({ ok: true });
  }),
);
router.get(
  '/sales',
  wrap(async (req, res) => res.json(await sales.listSales(T(req), req.query))),
);
router.get(
  '/sales/:id',
  wrap(async (req, res) => {
    const s = await sales.getSale(T(req), req.params.id);
    if (!s) return res.status(404).json({ error: 'Sale not found' });
    return res.json({
      ...s,
      receipt_url: `${publicAppUrl(req)}/api/pos/r/${s.receipt_token}`,
    });
  }),
);
router.post(
  '/sales/:id/return',
  wrap(async (req, res) =>
    res.json(
      await sales.returnItems(T(req), req.agent, req.params.id, req.body || {}),
    ),
  ),
);
router.post(
  '/sales/:id/cancel',
  wrap(async (req, res) =>
    res.json(await sales.cancelAwaiting(T(req), req.params.id, by(req))),
  ),
);

// Reports
router.get(
  '/reports',
  manager((r) => r.query.outletId),
  wrap(async (req, res) => res.json(await sales.report(T(req), req.query))),
);

module.exports = { router, publicRouter };
