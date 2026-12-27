import { describe, expect, it } from 'vitest';
import { move, newBlock, siteUrl } from './SitesSection';

describe('site editor helpers', () => {
  it('builds site links', () => {
    expect(siteUrl('atelier', '', 'https://app.example.com')).toBe(
      'https://app.example.com/s/atelier',
    );
    expect(siteUrl('atelier', 'about', 'https://app.example.com')).toBe(
      'https://app.example.com/s/atelier/about',
    );
  });
  it('moves items within bounds', () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(move([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });
  it('creates blocks with defaults and unique ids', () => {
    const a = newBlock('form');
    const b = newBlock('form');
    expect(a.data.fields).toEqual(['name', 'email']);
    expect(a.id).not.toBe(b.id);
    expect(newBlock('image').data).toEqual({});
  });
});
