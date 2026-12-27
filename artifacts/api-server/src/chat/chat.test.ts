import { describe, expect, it } from 'vitest';

const svc = require('./service.js');

describe('team chat input', () => {
  it('normalises channel names', () => {
    expect(svc.cleanName('#Sales Team')).toBe('sales-team');
    expect(svc.cleanName('ops_2027')).toBe('ops_2027');
    expect(() => svc.cleanName('')).toThrow(/lower-case/);
    expect(() => svc.cleanName('-bad')).toThrow();
    expect(() => svc.cleanName('a'.repeat(41))).toThrow();
  });
  it('keeps only safe attachment links', () => {
    expect(
      svc.cleanAttachments([
        {
          name: 'report.pdf',
          url: 'https://files.example.com/r.pdf',
          type: 'application/pdf',
          size: 10,
        },
        {
          name: 'local.png',
          url: '/uploads/123.png',
          type: 'image/png',
          size: '5',
        },
        { name: 'bad', url: 'javascript:alert(1)' },
        { name: '', url: 'https://x.com/a' },
      ]),
    ).toEqual([
      {
        name: 'report.pdf',
        url: 'https://files.example.com/r.pdf',
        type: 'application/pdf',
        size: 10,
      },
      {
        name: 'local.png',
        url: '/uploads/123.png',
        type: 'image/png',
        size: 5,
      },
    ]);
  });
  it('validates ids', () => {
    expect(svc.isId('3f2b8c1e-6a1d-4c2e-9b7a-1d2e3f4a5b6c')).toBe(true);
    expect(svc.isId('nope')).toBe(false);
  });
});
