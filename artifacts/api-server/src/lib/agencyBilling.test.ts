import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { pool } = require('./db.js');
const agencies = require('./agencies.js');
const billing = require('./agencyBilling.js');
const { resolveAiConfig } = require('./ai/providers/index.js');

const home = {
  features: {
    ai: true,
    smtp: true,
    hrms: false,
    payments: true,
    stores: false,
  },
  limits: {
    max_agents_allowed: 20,
    max_brands_allowed: null,
    conversation_limit: 2000,
    max_stores: 1,
  },
};
const plan = { kind: 'plan', name: 'Pro', price: '49.50' };

describe('what an agency can sell', () => {
  it('stores prices in minor units, also for currencies without decimals', () => {
    expect(billing.cleanOffer(plan, home).price).toBe(4950);
    expect(
      billing.cleanOffer({ ...plan, price: 5000, currency: 'JPY' }, home).price,
    ).toBe(5000);
  });

  it('refuses modules that its own plan lacks', () => {
    expect(() =>
      billing.cleanOffer({ ...plan, features: { hrms: true } }, home),
    ).toThrow(/does not include HR/);
  });

  it('caps limits at its own, and treats empty as its own limit', () => {
    const { limits } = billing.cleanOffer(
      { ...plan, limits: { max_agents_allowed: 500, max_brands_allowed: 3 } },
      home,
    );
    expect(limits).toEqual({
      max_agents_allowed: 20,
      max_brands_allowed: 3,
      conversation_limit: 2000,
      max_stores: 1,
    });
  });

  it('refuses bad prices, billing periods and kinds', () => {
    for (const input of [
      { ...plan, price: -1 },
      { ...plan, price: 'abc' },
      { ...plan, price: 1e12 },
      { ...plan, billing: 'one_time' },
      { ...plan, billing: 'week' },
      { ...plan, currency: 'dollars' },
      { ...plan, name: ' ' },
      { ...plan, kind: 'other' },
      { ...plan, limits: { max_agents_allowed: 1.5 } },
    ])
      expect(() => billing.cleanOffer(input, home)).toThrow();
  });
});

describe('agency domains', () => {
  let agency: Record<string, unknown> | null;
  let clients: string[];

  beforeEach(() => {
    agencies.clearHostCache();
    clients = ['client'];
    agency = {
      id: 'ag1',
      status: 'active',
      home_tenant_id: 'home',
      branding: { appName: 'Acme' },
      custom_js: 'window.acme = 1',
    };
    vi.spyOn(pool, 'connect').mockResolvedValue({
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    });
    vi.spyOn(pool, 'query').mockImplementation((async (
      sql: string,
      params: string[],
    ) => {
      if (sql.includes('agency_domains'))
        return { rows: agency && params[0] === 'app.acme.com' ? [agency] : [] };
      if (sql.includes('agency_id = $2'))
        return { rows: clients.includes(params[0]) ? [{}] : [] };
      if (sql.includes('FROM agencies a'))
        return { rows: agency ? [agency] : [] };
      return { rows: [] };
    }) as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("lets in only the agency's own people, and never a super admin", async () => {
    const allows = (host: string, tenantId: string, isSuperAdmin = false) =>
      agencies.hostAllowsAgent(host, { tenantId, isSuperAdmin });
    expect(await allows('app.acme.com', 'home')).toBe(true);
    expect(await allows('app.acme.com', 'client')).toBe(true);
    expect(await allows('app.acme.com', 'stranger')).toBe(false);
    expect(await allows('app.acme.com', 'home', true)).toBe(false);
    expect(await allows('omnicore.example', 'stranger')).toBe(true);
    expect(await allows('omnicore.example', 'home', true)).toBe(true);
  });

  it('serves the script only on the active domain', async () => {
    expect(await agencies.customJsForHost('app.acme.com')).toBe(
      'window.acme = 1',
    );
    expect(await agencies.customJsForHost('omnicore.example')).toBeNull();
    agency!.status = 'suspended';
    agencies.clearHostCache();
    expect(await agencies.customJsForHost('app.acme.com')).toBeNull();
    const b = await agencies.brandingForHost('app.acme.com');
    expect(b).toMatchObject({ appName: 'Acme', customJs: null });
  });

  it('refuses oversized scripts and clears empty ones', () => {
    expect(() => agencies.cleanCustomJs('x'.repeat(50_001))).toThrow(/50 KB/);
    expect(agencies.cleanCustomJs('  ')).toBeNull();
  });

  it("never gives an agency's clients the platform's AI key", async () => {
    vi.stubEnv('GEMINI_API_KEY', 'platform-key');
    expect(await resolveAiConfig('client')).toMatchObject({
      apiKey: null,
      source: 'none',
    });
    expect(await resolveAiConfig('home')).toMatchObject({
      apiKey: 'platform-key',
      source: 'platform',
    });
    agency = null;
    expect(await resolveAiConfig('direct')).toMatchObject({
      apiKey: 'platform-key',
      source: 'platform',
    });
  });
});
