import { describe, expect, it } from 'vitest';
import { parseContactsCsv, smsParts } from './CampaignsSection';

describe('campaign helpers', () => {
  it('reads contacts from CSV by header name, with quotes and CRLF', () => {
    const csv =
      'First Name,Last Name,E-mail,Mobile\r\n"Khan, Ayesha",,ayesha@example.com,0300 1234567\r\nBilal,Ahmed,bilal@example.com,\r\n,,,\r\n"Say ""hi""",,x@y.com,';
    expect(parseContactsCsv(csv)).toEqual([
      {
        name: 'Khan, Ayesha',
        email: 'ayesha@example.com',
        phone: '0300 1234567',
      },
      { name: 'Bilal Ahmed', email: 'bilal@example.com', phone: '' },
      { name: 'Say "hi"', email: 'x@y.com', phone: '' },
    ]);
    expect(parseContactsCsv('name,phone\nZara,+923217654321')).toEqual([
      { name: 'Zara', email: '', phone: '+923217654321' },
    ]);
    expect(parseContactsCsv('')).toEqual([]);
  });

  it('counts SMS parts like the server', () => {
    expect(smsParts('a'.repeat(160)).parts).toBe(1);
    expect(smsParts('a'.repeat(161)).parts).toBe(2);
    expect(smsParts('سلام').unicode).toBe(true);
    expect(smsParts('س'.repeat(71)).parts).toBe(2);
    expect(smsParts('').parts).toBe(0);
  });
});
