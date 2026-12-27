import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';

const wa = require('./whatsapp.js');
const svc = require('./service.js');

describe('WhatsApp webhook signature', () => {
  const secret = 'app-secret';
  const body = Buffer.from('{"entry":[]}');
  const good = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  it('accepts a correct signature and rejects everything else', () => {
    expect(wa.verifySignature(body, good, secret)).toBe(true);
    expect(wa.verifySignature(Buffer.from('{"entry":[1]}'), good, secret)).toBe(
      false,
    );
    expect(wa.verifySignature(body, good, 'other-secret')).toBe(false);
    expect(wa.verifySignature(body, 'sha256=abc', secret)).toBe(false);
    expect(wa.verifySignature(body, '', secret)).toBe(false);
    expect(wa.verifySignature(body, good, '')).toBe(false);
    expect(wa.verifySignature('not a buffer', good, secret)).toBe(false);
  });
});

describe('WhatsApp webhook parsing', () => {
  it('flattens messages and statuses', () => {
    const out = wa.parseWebhook({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '111' },
                contacts: [
                  { wa_id: '923001234567', profile: { name: 'Ayesha' } },
                ],
                messages: [
                  {
                    from: '923001234567',
                    id: 'wamid.1',
                    type: 'text',
                    text: { body: 'Hi there' },
                    timestamp: '1798389000',
                  },
                  {
                    from: '923001234567',
                    id: 'wamid.2',
                    type: 'image',
                    image: { caption: 'receipt' },
                  },
                  {
                    from: '923001234567',
                    id: 'wamid.3',
                    type: 'location',
                    location: {
                      latitude: 24.86,
                      longitude: 67.0,
                      name: 'Shop',
                    },
                  },
                ],
                statuses: [
                  {
                    id: 'wamid.out',
                    status: 'failed',
                    errors: [{ code: 131047, title: 'Re-engagement message' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(out.messages).toHaveLength(3);
    expect(out.messages[0]).toMatchObject({
      phoneNumberId: '111',
      from: '+923001234567',
      name: 'Ayesha',
      id: 'wamid.1',
      text: 'Hi there',
    });
    expect(out.messages[1].text).toBe(
      '📷 Photo: receipt (open WhatsApp to view)',
    );
    expect(out.messages[2].text).toContain('📍 Location: Shop');
    expect(out.messages[2].text).toContain('maps.google.com/?q=24.86,67');
    expect(out.statuses[0]).toEqual({
      phoneNumberId: '111',
      id: 'wamid.out',
      status: 'failed',
      error: 'Re-engagement message (131047)',
    });
  });
  it('ignores malformed input', () => {
    expect(wa.parseWebhook(null)).toEqual({ messages: [], statuses: [] });
    expect(
      wa.parseWebhook({
        entry: [{ changes: [{ value: { messages: [{ id: 'x' }] } }] }],
      }).messages,
    ).toHaveLength(0);
  });
  it('fills template fields', () => {
    expect(
      wa.renderTemplate('Hi {{1}}, order {{2}} ships {{3}}', ['Ali', '#12']),
    ).toBe('Hi Ali, order #12 ships {{3}}');
  });
});

describe('Phone channel rules', () => {
  it('turns editor HTML into plain text, with WhatsApp formatting', () => {
    expect(
      svc.toPlainText('<p>Hi <strong>Ali</strong> &amp; co</p><p>Line 2</p>', {
        whatsapp: true,
      }),
    ).toBe('Hi *Ali* & co\nLine 2');
    expect(svc.toPlainText('<p>Hi <strong>Ali</strong></p>')).toBe('Hi Ali');
    expect(svc.toPlainText('<p><a href="https://x.co">x.co link</a></p>')).toBe(
      'x.co link (https://x.co)',
    );
    expect(svc.toPlainText('1 < 2 stays')).toBe('1 < 2 stays');
  });
  it('only lets delivery status move forward (or fail)', () => {
    expect(svc.applyStatus('sent', 'delivered')).toBe('delivered');
    expect(svc.applyStatus('read', 'delivered')).toBeNull();
    expect(svc.applyStatus('delivered', 'failed')).toBe('failed');
    expect(svc.applyStatus('sent', 'weird')).toBeNull();
  });
  it("enforces WhatsApp's 24-hour reply window", () => {
    const recent = {
      channel: 'whatsapp',
      last_inbound_at: new Date(Date.now() - 3600_000).toISOString(),
    };
    const old = {
      channel: 'whatsapp',
      last_inbound_at: new Date(Date.now() - 25 * 3600_000).toISOString(),
    };
    expect(() => svc.assertCanReply(recent)).not.toThrow();
    expect(() => svc.assertCanReply(old)).toThrow(/24 hours/);
    expect(() =>
      svc.assertCanReply({ channel: 'whatsapp', last_inbound_at: null }),
    ).toThrow();
    expect(() =>
      svc.assertCanReply({ channel: 'sms', last_inbound_at: null }),
    ).not.toThrow();
    expect(svc.windowInfo(recent).open).toBe(true);
    expect(svc.windowInfo(old).open).toBe(false);
    expect(svc.windowInfo({ channel: 'sms' })).toBeNull();
  });
  it('validates templates', () => {
    expect(
      svc.cleanTemplate({
        name: 'order_update',
        language: 'en_US',
        params: ['Ali'],
      }),
    ).toMatchObject({
      name: 'order_update',
      language: 'en_US',
      params: ['Ali'],
    });
    expect(() =>
      svc.cleanTemplate({ name: 'Bad Name', language: 'en' }),
    ).toThrow();
    expect(() =>
      svc.cleanTemplate({ name: 'ok', language: 'en', params: [''] }),
    ).toThrow(/every template field/);
  });
});
