import { describe, expect, it } from 'vitest';

const t = require('./time.js');
const { slugify, cleanCalendar } = require('./service.js');

describe('time zones', () => {
  it('converts wall-clock times to UTC, including across daylight saving', () => {
    expect(
      t.zonedToUtc('2027-01-15', '09:00', 'Asia/Karachi').toISOString(),
    ).toBe('2027-01-15T04:00:00.000Z');
    // New York: EST (UTC-5) in winter, EDT (UTC-4) in summer.
    expect(
      t.zonedToUtc('2027-01-15', '09:00', 'America/New_York').toISOString(),
    ).toBe('2027-01-15T14:00:00.000Z');
    expect(
      t.zonedToUtc('2027-07-15', '09:00', 'America/New_York').toISOString(),
    ).toBe('2027-07-15T13:00:00.000Z');
    // The day the clocks go forward (14 March 2027) still maps 10:00 correctly.
    expect(
      t.zonedToUtc('2027-03-14', '10:00', 'America/New_York').toISOString(),
    ).toBe('2027-03-14T14:00:00.000Z');
    expect(t.dateIn(new Date('2027-01-15T20:00:00Z'), 'Asia/Karachi')).toBe(
      '2027-01-16',
    );
    expect(t.timeIn(new Date('2027-01-15T20:00:00Z'), 'Asia/Karachi')).toBe(
      '01:00',
    );
    expect(t.isValidZone('Asia/Karachi')).toBe(true);
    expect(t.isValidZone('Mars/Base')).toBe(false);
    expect(t.isValidZone(undefined)).toBe(false);
    expect(t.isValidZone('')).toBe(false);
  });

  it('cleans weekly hours', () => {
    const h = t.cleanHours({
      mon: [
        ['13:00', '17:00'],
        ['09:00', '12:00'],
        ['18:00', '17:00'],
        ['9am', '5pm'],
      ],
      tue: 'nope',
    });
    expect(h.mon).toEqual([
      ['09:00', '12:00'],
      ['13:00', '17:00'],
    ]);
    expect(h.tue).toEqual([]);
    expect(Object.keys(h)).toHaveLength(7);
  });
});

describe('free slots', () => {
  const base = {
    tz: 'Asia/Karachi',
    hours: t.cleanHours({ fri: [['09:00', '12:00']] }),
    durationMin: 60,
    intervalMin: 60,
    now: new Date('2027-01-01T00:00:00Z'),
    from: new Date('2027-01-15T00:00:00Z'), // a Friday
    to: new Date('2027-01-16T00:00:00Z'),
  };
  const local = (iso: string) => t.timeIn(new Date(iso), 'Asia/Karachi');

  it('lists slots inside working hours', () => {
    expect(t.freeSlots(base).map(local)).toEqual(['09:00', '10:00', '11:00']);
  });

  it('removes busy times and honours buffers', () => {
    const busy = [
      { start: '2027-01-15T05:00:00Z', end: '2027-01-15T05:30:00Z' },
    ]; // 10:00–10:30 local
    expect(t.freeSlots({ ...base, busy }).map(local)).toEqual([
      '09:00',
      '11:00',
    ]);
    // A 30-minute gap after each meeting also blocks 11:00 when the busy one ends at 10:30 + 30.
    expect(
      t
        .freeSlots({
          ...base,
          busy,
          intervalMin: 30,
          bufferAfterMin: 0,
          bufferBeforeMin: 30,
        })
        .map(local),
    ).toEqual(['09:00', '11:00']);
    expect(t.freeSlots({ ...base, busy, intervalMin: 30 }).map(local)).toEqual([
      '09:00',
      '10:30',
      '11:00',
    ]);
  });

  it('respects minimum notice, booking window and days off', () => {
    const now = new Date('2027-01-15T04:30:00Z'); // 09:30 local
    expect(t.freeSlots({ ...base, now, minNoticeMin: 60 }).map(local)).toEqual([
      '11:00',
    ]);
    expect(t.freeSlots({ ...base, maxDaysAhead: 5 })).toEqual([]);
    expect(t.freeSlots({ ...base, overrides: { '2027-01-15': [] } })).toEqual(
      [],
    );
    expect(
      t
        .freeSlots({
          ...base,
          overrides: { '2027-01-15': [['14:00', '15:00']] },
        })
        .map(local),
    ).toEqual(['14:00']);
  });
});

describe('calendar invites and settings', () => {
  it('builds a folded .ics with escaped text', () => {
    const ics = t.icsFor({
      uid: 'abc@omnicore',
      start: '2027-01-15T04:00:00Z',
      end: '2027-01-15T05:00:00Z',
      summary: 'Consultation, follow-up; with Acme',
      description: `Line one\nhttps://example.com/${'x'.repeat(100)}`,
      location: 'https://meet.example.com/abc',
      organizerEmail: 'hello@acme.test',
    });
    expect(ics).toContain('DTSTART:20270115T040000Z');
    expect(ics).toContain('SUMMARY:Consultation\\, follow-up\\; with Acme');
    expect(ics).toContain('METHOD:REQUEST');
    expect(
      ics.split('\r\n').every((l: string) => Buffer.byteLength(l) <= 75),
    ).toBe(true);
  });

  it('slugifies names and validates calendar settings', () => {
    expect(slugify('Free Consultation (30 min)!')).toBe(
      'free-consultation-30-min',
    );
    expect(slugify('مشورہ')).toBe('meeting');
    const c = cleanCalendar({
      name: ' Demo ',
      duration_min: 9999,
      buffer_after_min: -5,
      location_type: 'in_person',
      questions: [{ label: 'What do you need?', required: 1 }, { label: '' }],
      reminders: [{ minutes: 1, channel: 'sms' }],
    });
    expect(c).toMatchObject({
      name: 'Demo',
      duration_min: 480,
      buffer_after_min: 0,
      location_type: 'in_person',
      questions: [
        {
          id: 'q1',
          label: 'What do you need?',
          required: true,
          multiline: false,
        },
      ],
      reminders: [{ minutes: 5, channel: 'sms' }],
    });
    expect(() => cleanCalendar({ location_type: 'moon' })).toThrow(
      'Unknown location type',
    );
  });
});
