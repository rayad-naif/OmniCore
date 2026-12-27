import { describe, expect, it } from 'vitest';

const svc = require('./service.js');
const events = require('../lib/events.js');

describe('CRM input', () => {
  it('converts amounts to minor units', () => {
    expect(svc.toMinor('1,250.50')).toBe(125050);
    expect(svc.toMinor(99.999)).toBe(10000);
    expect(svc.toMinor('-5')).toBe(0);
    expect(svc.toMinor('abc')).toBe(0);
  });
  it('cleans tags', () => {
    expect(svc.cleanTags([' VIP ', 'vip', 'Hot  Lead', ''])).toEqual([
      'vip',
      'hot lead',
    ]);
    expect(svc.cleanTags('a, b ,a')).toEqual(['a', 'b']);
    expect(
      svc.cleanTags(Array.from({ length: 40 }, (_, i) => `t${i}`)),
    ).toHaveLength(30);
  });
  it('validates stages', () => {
    expect(
      svc.cleanStages([{ name: 'New', probability: 150, color: 'nope' }]),
    ).toEqual([{ id: null, name: 'New', probability: 100, color: 'slate' }]);
    expect(() => svc.cleanStages([{ name: '' }])).toThrow(/at least one stage/);
    expect(() =>
      svc.cleanStages(
        Array.from({ length: 21 }, (_, i) => ({ name: `S${i}` })),
      ),
    ).toThrow(/up to 20/);
  });
});

describe('events', () => {
  it('delivers events to listeners after the current call', async () => {
    const got: unknown[] = [];
    const off = events.on((e: unknown) => got.push(e));
    events.emit('t1', 'contact.tag_added', { tag: 'vip' });
    expect(got).toHaveLength(0);
    await new Promise((r) => setImmediate(r));
    expect(got[0]).toMatchObject({
      tenantId: 't1',
      type: 'contact.tag_added',
      data: { tag: 'vip' },
    });
    off();
    events.emit('t1', 'x', {});
    await new Promise((r) => setImmediate(r));
    expect(got).toHaveLength(1);
  });
});
