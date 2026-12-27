import { describe, expect, it } from 'vitest';
import { templateParams, windowLeft } from './PhoneChannels';

describe('SMS & WhatsApp helpers', () => {
  it('shows time left in the 24-hour window', () => {
    const now = Date.parse('2027-01-01T10:00:00Z');
    expect(windowLeft('2027-01-01T15:12:00Z', now)).toBe('5h 12m');
    expect(windowLeft('2027-01-01T10:40:00Z', now)).toBe('40m');
    expect(windowLeft('2027-01-01T09:00:00Z', now)).toBeNull();
    expect(windowLeft(null, now)).toBeNull();
  });
  it('counts template fields', () => {
    expect(templateParams('Hi {{1}}, order {{2}} for {{1}}')).toBe(2);
    expect(templateParams('No fields')).toBe(0);
  });
});
