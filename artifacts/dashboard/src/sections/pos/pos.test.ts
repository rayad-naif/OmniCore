import { describe, expect, it } from 'vitest';
import { decimals, fmtQty, money, parseCsv, toMajor, toMinor } from './shared';
import { addToCart } from './Terminal';

describe('POS money and quantities', () => {
  it('converts between rupees and paisa', () => {
    expect(toMinor('1,171.50', 'pkr')).toBe(117150);
    expect(toMinor('', 'pkr')).toBe(0);
    expect(toMajor(117150, 'pkr')).toBe('1171.50');
    expect(decimals('jpy')).toBe(0);
    expect(toMinor('500', 'jpy')).toBe(500);
    expect(money(117100, 'pkr')).toMatch(/1,171/);
  });
  it('shows weights without trailing zeros', () => {
    expect(fmtQty('1.250')).toBe('1.25');
    expect(fmtQty(3)).toBe('3');
  });
  it('parses product CSV with quoted values', () => {
    expect(
      parseCsv('Name,Barcode,Price\r\n"Milk, 1L",8964000000011,250\n'),
    ).toEqual([{ name: 'Milk, 1L', barcode: '8964000000011', price: '250' }]);
  });
});

describe('cart', () => {
  const milk = {
    variant_id: 'm',
    product_id: 'p',
    name: 'Milk',
    unit: 'pcs',
    sold_by_weight: false,
    track_serials: false,
    prescription_required: false,
    price: 25000,
  };
  it('adds the same item to one line, but weighed items get their own line', () => {
    let c = addToCart([], milk);
    c = addToCart(c, milk);
    expect(c).toHaveLength(1);
    expect(c[0].qty).toBe(2);
    const tomato = {
      ...milk,
      variant_id: 't',
      sold_by_weight: true,
      unit: 'kg',
    };
    c = addToCart(addToCart(c, tomato, 1.2), tomato, 0.8);
    expect(c.filter((l) => l.variant_id === 't').map((l) => l.qty)).toEqual([
      1.2, 0.8,
    ]);
  });
});
