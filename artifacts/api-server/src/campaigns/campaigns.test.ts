import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const providers = require('./providers.js');
const r = require('./render.js');

beforeAll(() => {
  process.env.JWT_SECRET ||= 'test-secret-for-campaigns';
});

type Call = { url: string; init: RequestInit };
function mockFetch(reply: unknown, status = 200) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = typeof reply === 'string' ? reply : JSON.stringify(reply);
      return new Response(body, { status });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('SMS providers', () => {
  const to = '+923001234567';

  it('Twilio posts a form with basic auth and returns the sid', async () => {
    const calls = mockFetch({ sid: 'SM1' }, 201);
    const res = await providers.PROVIDERS.twilio.send({
      creds: { account_sid: 'AC1', auth_token: 'tok' },
      from: '+15550001111',
      to,
      text: 'Hi',
    });
    expect(res.id).toBe('SM1');
    expect(calls[0].url).toContain('/Accounts/AC1/Messages.json');
    expect(String(calls[0].init.body)).toBe(
      'To=%2B923001234567&Body=Hi&From=%2B15550001111',
    );
    expect(
      (calls[0].init.headers as Record<string, string>).Authorization,
    ).toBe(`Basic ${Buffer.from('AC1:tok').toString('base64')}`);
  });

  it('Vonage sends digits and unicode type for Urdu, and reports errors', async () => {
    let calls = mockFetch({ messages: [{ status: '0', 'message-id': 'v1' }] });
    await providers.PROVIDERS.vonage.send({
      creds: { api_key: 'k', api_secret: 's' },
      from: 'OmniCore',
      to,
      text: 'سلام',
    });
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get('to')).toBe('923001234567');
    expect(body.get('type')).toBe('unicode');

    calls = mockFetch({
      messages: [{ status: '4', 'error-text': 'Bad credentials' }],
    });
    await expect(
      providers.PROVIDERS.vonage.send({
        creds: { api_key: 'k', api_secret: 's' },
        from: 'X',
        to,
        text: 'a',
      }),
    ).rejects.toThrow('Vonage: Bad credentials');
  });

  it('Plivo, Telnyx and MessageBird return their message ids', async () => {
    mockFetch({ message_uuid: ['p1'] }, 202);
    expect(
      (
        await providers.PROVIDERS.plivo.send({
          creds: { auth_id: 'A', auth_token: 'T' },
          from: '+15550001111',
          to,
          text: 'x',
        })
      ).id,
    ).toBe('p1');
    mockFetch({ data: { id: 't1' } });
    expect(
      (
        await providers.PROVIDERS.telnyx.send({
          creds: { api_key: 'K' },
          from: '+15550001111',
          to,
          text: 'x',
        })
      ).id,
    ).toBe('t1');
    const calls = mockFetch({ id: 'm1' }, 201);
    expect(
      (
        await providers.PROVIDERS.messagebird.send({
          creds: { access_key: 'K' },
          from: 'Brand',
          to,
          text: 'x',
        })
      ).id,
    ).toBe('m1');
    expect(JSON.parse(String(calls[0].init.body)).recipients).toEqual([
      '923001234567',
    ]);
  });

  it('the custom gateway fills placeholders and checks the reply', async () => {
    const calls = mockFetch('{"status":"OK","data":{"id":"g7"}}');
    const res = await providers.PROVIDERS.http.send({
      creds: {
        url: 'https://93.184.216.34/send?key=abc&to={{to_local}}',
        method: 'POST',
        body_format: 'json',
        body: '{"to":"{{to_digits}}","msg":"{{message}}","sender":"{{from}}"}',
        headers: 'X-Api-Key: secret',
        success_contains: '"OK"',
        id_field: 'data.id',
      },
      from: 'BRAND',
      to,
      text: 'Hello "friend"\nbye',
    });
    expect(res.id).toBe('g7');
    expect(calls[0].url).toBe(
      'https://93.184.216.34/send?key=abc&to=03001234567',
    );
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      to: '923001234567',
      msg: 'Hello "friend"\nbye',
      sender: 'BRAND',
    });

    mockFetch('{"status":"FAILED"}');
    await expect(
      providers.PROVIDERS.http.send({
        creds: {
          url: 'https://93.184.216.34/send',
          body: '{}',
          success_contains: '"OK"',
        },
        from: '',
        to,
        text: 'x',
      }),
    ).rejects.toThrow(/unexpected reply/);
  });

  it('the custom gateway refuses private addresses', async () => {
    const calls = mockFetch('ok');
    await expect(
      providers.PROVIDERS.http.send({
        creds: { url: 'http://127.0.0.1:8080/x', method: 'GET' },
        from: '',
        to,
        text: 'x',
      }),
    ).rejects.toThrow(/private address/);
    expect(calls).toHaveLength(0);
  });

  it('validates required credentials and gateway templates', () => {
    expect(() =>
      providers.validateCredentials('twilio', { account_sid: 'A' }),
    ).toThrow('Auth token is required');
    expect(() =>
      providers.validateCredentials('http', { url: 'ftp://x' }),
    ).toThrow(/https/);
    expect(() =>
      providers.validateCredentials('http', {
        url: 'https://x.com',
        body_format: 'json',
        body: '{"to": {{to}}',
      }),
    ).toThrow(/valid JSON/);
    expect(() => providers.validateCredentials('nope', {})).toThrow(
      'Unknown SMS provider',
    );
  });

  it('parses inbound replies per provider', () => {
    expect(
      providers.PROVIDERS.twilio.inbound({
        body: { From: '+92300', Body: 'STOP', MessageSid: 'SM1' },
      }),
    ).toEqual({ from: '+92300', text: 'STOP', id: 'SM1' });
    expect(
      providers.PROVIDERS.vonage.inbound({
        body: {},
        query: { msisdn: '92300', text: 'stop' },
      }),
    ).toEqual({ from: '92300', text: 'stop', id: '' });
    expect(
      providers.PROVIDERS.telnyx.inbound({
        body: {
          data: {
            event_type: 'message.received',
            payload: {
              id: 'tx1',
              from: { phone_number: '+1555' },
              text: 'START',
            },
          },
        },
      }),
    ).toEqual({ from: '+1555', text: 'START', id: 'tx1' });
  });
});

describe('campaign rendering', () => {
  it('fills merge tags with fallbacks and escapes HTML', () => {
    const vars = r.contactVars(
      { display_name: 'Ayesha <Khan>', email: 'a@x.com', brand_name: 'Shop' },
      { unsubscribe_url: 'https://x/u/1' },
    );
    expect(r.fill('Hi {{first_name}}, from {{brand}}', vars)).toBe(
      'Hi Ayesha, from Shop',
    );
    expect(r.fill('Dear {{ last_name | friend }}', vars, { html: true })).toBe(
      'Dear &lt;Khan&gt;',
    );
    expect(r.fill('Hi {{first_name|there}}', r.contactVars({}))).toBe(
      'Hi there',
    );
    expect(
      r.fill('{{unknown}} {{unsubscribe_url}}', vars, { html: true }),
    ).toBe('{{unknown}} https://x/u/1');
  });

  it('normalises phone numbers with the default country code', () => {
    expect(r.normalizePhone('0300 1234567', '+92')).toBe('+923001234567');
    expect(r.normalizePhone('+92 (300) 123-4567', '')).toBe('+923001234567');
    expect(r.normalizePhone('00923001234567', '')).toBe('+923001234567');
    expect(r.normalizePhone('3001234567', '')).toBe('');
    expect(r.normalizePhone('12', '+92')).toBe('');
  });

  it('counts SMS parts for GSM-7 and Unicode text', () => {
    expect(r.smsSegments('a'.repeat(160))).toEqual({
      length: 160,
      parts: 1,
      unicode: false,
    });
    expect(r.smsSegments('a'.repeat(161)).parts).toBe(2);
    expect(r.smsSegments('€'.repeat(80)).length).toBe(160);
    const urdu = r.smsSegments('س'.repeat(71));
    expect(urdu.unicode).toBe(true);
    expect(urdu.parts).toBe(2);
  });

  it('recognises STOP and START replies', () => {
    expect(r.keyword(' Stop ')).toBe('stop');
    expect(r.keyword('UNSUBSCRIBE.')).toBe('stop');
    expect(r.keyword('start')).toBe('start');
    expect(r.keyword('please stop sending')).toBeNull();
  });

  it('signs and verifies unsubscribe tokens', () => {
    const id = '3f2b8c1e-6a1d-4c2e-9b7a-1d2e3f4a5b6c';
    const token = r.unsubscribeToken(id);
    expect(r.verifyUnsubscribeToken(token)).toBe(id);
    expect(r.verifyUnsubscribeToken(`${id}.forged`)).toBeNull();
    expect(
      r.verifyUnsubscribeToken(
        token.replace(id, '3f2b8c1e-6a1d-4c2e-9b7a-1d2e3f4a5b6d'),
      ),
    ).toBeNull();
  });

  it('builds a plain-text version of an email', () => {
    expect(
      r.htmlToText(
        '<p>Hi &amp; welcome</p><ul><li>One</li></ul><a href="https://x.com">Shop</a>',
      ),
    ).toBe('Hi & welcome\n- One\nShop (https://x.com)');
  });
});
