import { describe, expect, it } from 'vitest';
import { layoutDay, toLocalInput, weekStart } from './CalendarsSection';

describe('calendar helpers', () => {
  it('starts weeks on Monday', () => {
    expect(weekStart(new Date(2027, 0, 17, 15)).toDateString()).toBe(
      new Date(2027, 0, 11).toDateString(),
    ); // Sunday → Monday before
    expect(weekStart(new Date(2027, 0, 11, 9)).toDateString()).toBe(
      new Date(2027, 0, 11).toDateString(),
    );
  });

  it('formats datetime-local values in local time', () => {
    expect(toLocalInput(new Date(2027, 2, 5, 9, 7))).toBe('2027-03-05T09:07');
  });

  it('puts overlapping appointments side by side', () => {
    const at = (h: number, m = 0) => new Date(2027, 0, 11, h, m).toISOString();
    const out = layoutDay([
      { id: 'a', starts_at: at(9), ends_at: at(10) },
      { id: 'b', starts_at: at(9, 30), ends_at: at(10, 30) },
      { id: 'c', starts_at: at(11), ends_at: at(12) },
    ]);
    const by = Object.fromEntries(out.map((o) => [o.item.id, o]));
    expect([by.a.col, by.a.cols, by.b.col, by.b.cols]).toEqual([0, 2, 1, 2]);
    expect([by.c.col, by.c.cols]).toEqual([0, 1]);
  });
});
