import { describe, expect, it } from 'vitest';

const g = require('./graph.js');
const svc = require('./service.js');
const channels = require('../channels/service.js');

describe('Meta webhooks', () => {
  it('reads Messenger messages, postbacks, deliveries, reads and leads', () => {
    const out = g.parseWebhook({
      object: 'page',
      entry: [
        {
          id: 'PAGE1',
          messaging: [
            {
              sender: { id: 'U1' },
              recipient: { id: 'PAGE1' },
              message: { mid: 'm1', text: 'Hello' },
            },
            {
              sender: { id: 'PAGE1' },
              recipient: { id: 'U1' },
              message: { mid: 'm2', text: 'echo', is_echo: true },
            },
            {
              sender: { id: 'U1' },
              message: {
                mid: 'm3',
                attachments: [
                  { type: 'image', payload: { url: 'https://cdn.fb/x.jpg' } },
                ],
              },
            },
            { sender: { id: 'U1' }, postback: { title: 'Get started' } },
            { sender: { id: 'U1' }, delivery: { mids: ['out1'] } },
            { sender: { id: 'U1' }, read: { watermark: 1798390000000 } },
          ],
          changes: [
            {
              field: 'leadgen',
              value: {
                leadgen_id: 'L1',
                page_id: 'PAGE1',
                form_id: 'F1',
                ad_id: 'A1',
              },
            },
          ],
        },
      ],
    });
    expect(out.messages.map((m: { text: string }) => m.text)).toEqual([
      'Hello',
      '📷 Photo: https://cdn.fb/x.jpg',
      'Get started',
    ]);
    expect(out.messages[0]).toMatchObject({
      channel: 'messenger',
      accountId: 'PAGE1',
      sender: 'U1',
      mid: 'm1',
    });
    expect(out.deliveries).toEqual([
      {
        channel: 'messenger',
        accountId: 'PAGE1',
        sender: 'U1',
        mids: ['out1'],
      },
    ]);
    expect(out.reads[0].watermark).toBe(1798390000000);
    expect(out.leads).toEqual([
      { pageId: 'PAGE1', leadgenId: 'L1', formId: 'F1', adId: 'A1' },
    ]);
  });
  it('reads Instagram messages and ignores unknown objects', () => {
    const out = g.parseWebhook({
      object: 'instagram',
      entry: [
        {
          id: 'IG1',
          messaging: [
            {
              sender: { id: 'S1' },
              message: { mid: 'i1', text: 'Hi', reply_to: { story: {} } },
            },
          ],
        },
      ],
    });
    expect(out.messages[0]).toMatchObject({
      channel: 'instagram',
      accountId: 'IG1',
      text: '(Replied to your story)\nHi',
    });
    expect(g.parseWebhook({ object: 'user', entry: [] }).messages).toHaveLength(
      0,
    );
    expect(g.parseWebhook(null).messages).toHaveLength(0);
  });
  it('keeps only https attachment links', () => {
    expect(
      g.messageText({
        attachments: [
          { type: 'file', payload: { url: 'javascript:alert(1)' } },
        ],
      }),
    ).toBe('📎 File');
  });
});

describe('Lead Ads and ads', () => {
  it('picks name, email and phone from lead answers', () => {
    const f = g.leadFields([
      { name: 'full_name', values: ['Ayesha Khan'] },
      { name: 'email', values: ['AYESHA@Example.com'] },
      { name: 'phone_number', values: ['+923001234567'] },
      { name: 'which_service?', values: ['Bridal makeup'] },
    ]);
    expect(f).toMatchObject({
      name: 'Ayesha Khan',
      email: 'ayesha@example.com',
      phone: '+923001234567',
    });
    expect(f.answers['which_service?']).toBe('Bridal makeup');
    expect(
      g.leadFields([
        { name: 'first_name', values: ['Ali'] },
        { name: 'last_name', values: ['Raza'] },
      ]).name,
    ).toBe('Ali Raza');
  });
  it('turns insights into numbers and counts leads once', () => {
    expect(
      g.metrics({
        spend: '12.50',
        impressions: '1000',
        clicks: '40',
        ctr: '4',
        cpc: '0.31',
        actions: [
          { action_type: 'lead', value: '3' },
          { action_type: 'onsite_conversion.lead_grouped', value: '3' },
          { action_type: 'link_click', value: '40' },
        ],
      }),
    ).toEqual({
      spend: 12.5,
      impressions: 1000,
      reach: 0,
      clicks: 40,
      ctr: 4,
      cpc: 0.31,
      leads: 3,
    });
    expect(g.metrics(undefined).spend).toBe(0);
  });
  it('builds the Facebook Login link with the needed permissions', () => {
    const u = new URL(
      g.loginUrl({
        appId: '123',
        redirectUri: 'https://app.example.com/api/meta/oauth/callback',
        state: 's',
      }),
    );
    expect(u.searchParams.get('client_id')).toBe('123');
    expect(u.searchParams.get('scope')).toContain('pages_messaging');
    expect(u.searchParams.get('scope')).toContain('instagram_manage_messages');
    expect(u.searchParams.get('scope')).toContain('leads_retrieval');
    expect(u.searchParams.get('scope')).toContain('ads_management');
  });
});

describe('Facebook login state', () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
  const t = '3f2b8c1e-6a1d-4c2e-9b7a-1d2e3f4a5b6c';
  const a = '9a2b8c1e-6a1d-4c2e-9b7a-1d2e3f4a5b6d';
  it('round-trips and rejects tampering or expiry', () => {
    const s = svc.signState(t, a);
    expect(svc.verifyState(s)).toEqual({ tenantId: t, agentId: a });
    const [body, mac] = s.split('.');
    const forged = Buffer.from(
      JSON.stringify({ t: a, a, e: Date.now() + 60000 }),
    ).toString('base64url');
    expect(svc.verifyState(`${forged}.${mac}`)).toBeNull();
    expect(svc.verifyState(`${body}.x${mac.slice(1)}`)).toBeNull();
    expect(
      svc.verifyState(svc.signState(t, a, Date.now() - 16 * 60_000)),
    ).toBeNull();
    expect(svc.verifyState('')).toBeNull();
  });
});

describe('Messenger and Instagram reply windows', () => {
  const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  it('allows replies for 7 days and refuses after', () => {
    expect(() =>
      channels.assertCanReply({
        channel: 'messenger',
        last_inbound_at: at(30),
      }),
    ).not.toThrow();
    expect(() =>
      channels.assertCanReply({
        channel: 'instagram',
        last_inbound_at: at(24 * 8),
      }),
    ).toThrow(/7 days/);
    expect(
      channels.windowInfo({ channel: 'messenger', last_inbound_at: at(2) })
        .open,
    ).toBe(true);
    expect(channels.REMOTE_CHANNELS).toEqual(
      expect.arrayContaining(['messenger', 'instagram']),
    );
  });
});
