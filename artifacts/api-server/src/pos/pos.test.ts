import { describe, expect, it } from 'vitest';

const p = require('./pricing.js');
const { receiptHtml } = require('./receipt.js');

describe('cart totals', () => {
  it('handles tax-inclusive prices (Pakistan GST style)', () => {
    // Rs 1,170.00 including 17% GST → 170.00 tax
    const r = p.computeCart([{ qty: 1, unit_price: 117000, tax_rate: 17 }], {
      taxInclusive: true,
    });
    expect(r).toMatchObject({
      subtotal: 117000,
      discount: 0,
      tax: 17000,
      total: 117000,
    });
  });

  it('adds tax on top when prices exclude it', () => {
    const r = p.computeCart([{ qty: 2, unit_price: 50000, tax_rate: 18 }], {
      taxInclusive: false,
    });
    expect(r).toMatchObject({ subtotal: 100000, tax: 18000, total: 118000 });
  });

  it('sells by weight with 3-decimal quantities', () => {
    const r = p.computeCart([{ qty: 1.255, unit_price: 40000, tax_rate: 0 }], {
      taxInclusive: true,
    });
    expect(r.total).toBe(50200); // 1.255 kg × Rs 400
  });

  it('spreads a cart discount over lines so tax stays right', () => {
    const r = p.computeCart(
      [
        { qty: 1, unit_price: 30000, tax_rate: 0 },
        { qty: 1, unit_price: 10000, tax_rate: 10 },
      ],
      { taxInclusive: false, cartDiscountPercent: 10 },
    );
    expect(r.discount).toBe(4000);
    expect(
      r.lines.map((l: { cart_discount: number }) => l.cart_discount),
    ).toEqual([3000, 1000]);
    expect(r.tax).toBe(900); // 10% of (10000 − 1000)
    expect(r.total).toBe(36900);
  });

  it('applies the best promotion per line, including buy 2 get 1', () => {
    const promos = [
      {
        name: '10% off drinks',
        kind: 'percent',
        value: 10,
        scope: 'category',
        target_ids: ['drinks'],
      },
      {
        name: 'Buy 2 get 1',
        kind: 'buy_x_get_y',
        buy_qty: 2,
        get_qty: 1,
        scope: 'product',
        target_ids: ['cola'],
      },
    ];
    const r = p.computeCart(
      [
        {
          product_id: 'cola',
          category_id: 'drinks',
          qty: 6,
          unit_price: 10000,
          tax_rate: 0,
        },
      ],
      { taxInclusive: true, promotions: promos },
    );
    expect(r.lines[0].promo_name).toBe('Buy 2 get 1');
    expect(r.discount).toBe(20000); // 2 free of 6
    const small = p.computeCart(
      [
        {
          product_id: 'cola',
          category_id: 'drinks',
          qty: 2,
          unit_price: 10000,
          tax_rate: 0,
        },
      ],
      {
        promotions: promos,
      },
    );
    expect(small.lines[0].promo_name).toBe('10% off drinks');
  });

  it('rounds cash totals to a step', () => {
    const r = p.computeCart([{ qty: 1, unit_price: 12345, tax_rate: 0 }], {
      roundingStep: 100,
    });
    expect(r).toMatchObject({ total: 12300, rounding: -45 });
  });

  it('settles split payments and only gives change for cash', () => {
    expect(
      p.settle(10000, [
        { method: 'card', amount: 4000 },
        { method: 'cash', amount: 7000 },
      ]),
    ).toEqual({
      paid: 11000,
      change: 1000,
      due: 0,
    });
    expect(() => p.settle(10000, [{ method: 'card', amount: 12000 }])).toThrow(
      'Only cash',
    );
    expect(p.settle(10000, [{ method: 'cash', amount: 5000 }]).due).toBe(5000);
    expect(() => p.settle(100, [{ method: 'cash', amount: 0 }])).toThrow(
      'amount',
    );
  });
});

describe('pharmacy batches', () => {
  const today = '2027-01-15';
  const batches = [
    { id: 'late', expiry_date: '2027-12-31', quantity: 50 },
    { id: 'soon', expiry_date: '2027-02-01', quantity: 5 },
    { id: 'expired', expiry_date: '2027-01-01', quantity: 100 },
    { id: 'none', expiry_date: null, quantity: 10 },
  ];
  it('takes the soonest expiry first and never expired stock', () => {
    expect(p.allocateBatches(batches, 8, today)).toEqual([
      { batch_id: 'soon', qty: 5 },
      { batch_id: 'late', qty: 3 },
    ]);
  });
  it('refuses when only expired stock would cover it', () => {
    expect(() => p.allocateBatches(batches, 70, today)).toThrow(/unexpired/);
  });
});

describe('scale barcodes', () => {
  it('validates EAN-13 check digits', () => {
    expect(p.ean13Valid('4006381333931')).toBe(true);
    expect(p.ean13Valid('4006381333932')).toBe(false);
  });
  it('reads weight- and price-embedded labels', () => {
    // 21 | 00123 | 01255 | check  → item 00123, 1.255 kg
    const code = '210012301255';
    const check =
      (10 -
        (code
          .split('')
          .reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0) %
          10)) %
      10;
    expect(p.parseScaleBarcode(code + check)).toEqual({
      itemCode: '00123',
      weight: 1.255,
    });
    expect(p.parseScaleBarcode(code + check, { mode: 'price' })).toEqual({
      itemCode: '00123',
      price: 1255,
    });
    expect(p.parseScaleBarcode('4006381333931')).toBeNull(); // normal product barcode
  });
});

describe('receipt', () => {
  it('escapes text and shows totals, payments and change', () => {
    const html = receiptHtml({
      number: 'MAIN-000001',
      outlet_name: 'Ali <Mart>',
      currency: 'pkr',
      lines: [
        {
          name: 'Milk 1L',
          qty: 2,
          unit_price: 25000,
          discount: 0,
          total: 50000,
          serials: [],
        },
      ],
      payments: [{ method: 'cash', amount: 60000 }],
      returns: [],
      subtotal: 50000,
      discount_total: 0,
      tax_total: 0,
      rounding: 0,
      total: 50000,
      change_due: 10000,
      created_at: '2027-01-15T10:00:00Z',
    });
    expect(html).toContain('Ali &lt;Mart&gt;');
    expect(html).toContain('MAIN-000001');
    expect(html).toContain('Change');
    expect(html).not.toContain('<Mart>');
  });
});

describe('product validation', () => {
  const { cleanProduct, cleanVariants } = require('./catalog.js');
  it('cleans product settings and defaults the unit for weighed goods', () => {
    const p = cleanProduct({
      name: ' Basmati rice ',
      sold_by_weight: true,
      tax_rate: 250,
      reorder_level: -3,
      scale_code: '0-01-23',
      unit: 'bogus',
    });
    expect(p).toMatchObject({
      name: 'Basmati rice',
      unit: 'kg',
      sold_by_weight: true,
      tax_rate: 100,
      reorder_level: 0,
      scale_code: '00123',
      track_stock: true,
    });
    expect(() => cleanProduct({ name: '' })).toThrow('name is required');
    expect(
      cleanProduct({ unit: 'strip' }, { name: 'Panadol', track_batches: true })
        .track_batches,
    ).toBe(true);
  });
  it('cleans variants and refuses the same barcode twice', () => {
    expect(cleanVariants(undefined, 5000)).toEqual([
      {
        id: null,
        name: '',
        sku: '',
        barcode: null,
        price: 5000,
        cost: 0,
        active: true,
      },
    ]);
    const v = cleanVariants([
      { name: 'Large', barcode: ' 89 64 ', price: '120.4', cost: -1 },
    ]);
    expect(v[0]).toMatchObject({
      name: 'Large',
      barcode: '8964',
      price: 120,
      cost: 0,
    });
    expect(() => cleanVariants([{ barcode: '1' }, { barcode: '1' }])).toThrow(
      'used twice',
    );
  });
  it('formats receipt money for PKR and zero-decimal currencies', () => {
    const { fmt } = require('./receipt.js');
    expect(fmt(117100, 'pkr')).toMatch(/1,171/);
    expect(fmt(500, 'jpy')).toMatch(/500/);
  });
});

describe('input guards', () => {
  const c = require('./catalog.js');
  const { cleanPayments } = require('./sales.js');
  it('validates ids, money and text', () => {
    expect(c.isId('3f2b8c1e-6a1d-4c2e-9b7a-1d2e3f4a5b6c')).toBe(true);
    expect(c.isId("1' OR 1=1")).toBe(false);
    expect(c.money('-5')).toBe(0);
    expect(c.money('12.6')).toBe(13);
    expect(c.str('  x  ', 10)).toBe('x');
    expect(c.str('abcdef', 3)).toBe('abc');
    expect(c.httpError(409, 'x').status).toBe(409);
  });
  it('cleans tenders and rejects unknown methods', () => {
    expect(
      cleanPayments([
        { method: 'wallet', amount: '1000.4', reference: ' JC-1 ' },
      ]),
    ).toEqual([
      { method: 'wallet', amount: 1000, reference: 'JC-1', gift_card_code: '' },
    ]);
    expect(() => cleanPayments([{ method: 'bitcoin', amount: 1 }])).toThrow(
      'Unknown payment method',
    );
    expect(cleanPayments(undefined)).toEqual([]);
  });
});
