import { describe, expect, it } from 'vitest';
import {
  boardColumns,
  dueLabel,
  money,
  positionAt,
  type Opportunity,
} from './CrmSection';

const deal = (over: Partial<Opportunity>): Opportunity =>
  ({
    id: 'd',
    pipeline_id: 'p',
    stage_id: 's1',
    visitor_id: null,
    name: 'Deal',
    value_minor: 1000,
    status: 'open',
    lost_reason: null,
    owner_id: null,
    owner_name: null,
    contact_name: null,
    contact_email: null,
    contact_phone: null,
    source: '',
    expected_close: null,
    notes: '',
    position: 0,
    currency: 'USD',
    next_task_due: null,
    open_tasks: 0,
    created_at: '',
    ...over,
  }) as Opportunity;

describe('CRM helpers', () => {
  it('groups open deals per stage in order with totals', () => {
    const stages = [
      { id: 's1', name: 'New', probability: 10, color: 'slate', position: 0 },
      {
        id: 's2',
        name: 'Won-ish',
        probability: 90,
        color: 'emerald',
        position: 1,
      },
    ];
    const cols = boardColumns(stages, [
      deal({ id: 'a', position: 2, value_minor: 500 }),
      deal({ id: 'b', position: 1, value_minor: 250 }),
      deal({ id: 'c', stage_id: 's2', value_minor: 100 }),
      deal({ id: 'x', status: 'won', value_minor: 9999 }),
    ]);
    expect(cols[0].deals.map((d) => d.id)).toEqual(['b', 'a']);
    expect(cols[0].total).toBe(750);
    expect(cols[1].total).toBe(100);
  });
  it('finds a position between neighbours', () => {
    const deals = [{ position: 1 }, { position: 2 }];
    expect(positionAt(deals, 0)).toBe(0);
    expect(positionAt(deals, 1)).toBe(1.5);
    expect(positionAt(deals, 2)).toBe(3);
    expect(positionAt([], 0)).toBe(0);
  });
  it('labels due dates', () => {
    const now = new Date('2027-01-10T12:00:00').getTime();
    expect(dueLabel('2027-01-08T09:00:00', now)?.text).toBe('Overdue 2d');
    expect(dueLabel('2027-01-10T18:00:00', now)?.text).toBe('Today');
    expect(dueLabel('2027-01-11T09:00:00', now)?.text).toBe('Tomorrow');
    expect(dueLabel(null, now)).toBeNull();
  });
  it('formats money from minor units', () => {
    expect(money(125050, 'USD')).toContain('1,250.50');
    expect(money(500000, 'USD')).toContain('5,000');
  });
});
