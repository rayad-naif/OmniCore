import { afterEach, describe, expect, it, vi } from 'vitest';

const { pool } = require('./db.js');
const { DEFAULT_PLANS, PRODUCT_PLANS } = require('./plansRepo.js');
const { allows, modulesForPath, normalizeModules } = require('./modules.js');
const { syncAgencyWithPlan } = require('./agencyPlan.js');

// Loaded by a variable path because the marketing site is another TypeScript
// project; its plans must match the ones customers are charged for.
const marketingPlans = '../../../marketing-site/src/lib/plans';
type ShownPlan = { slug: string; monthlyUsd: number; features: string[] };
const { PLANS, PRODUCT_PLANS: SHOWN_PRODUCTS } = (await import(
  marketingPlans
)) as { PLANS: ShownPlan[]; PRODUCT_PLANS: ShownPlan[] };

describe('default plans', () => {
  it('charge what the public pages show', () => {
    const paid = DEFAULT_PLANS.filter((p: { cents: number }) => p.cents > 0);
    expect(
      paid.map((p: { slug: string; cents: number }) => [p.slug, p.cents]),
    ).toEqual(PLANS.map((p) => [p.slug, p.monthlyUsd * 100]));
  });

  it('give the limits the public pages show', () => {
    for (const { slug, features } of PLANS.slice(0, 2)) {
      const row = DEFAULT_PLANS.find((p: { slug: string }) => p.slug === slug);
      expect(features).toContain(
        `${row.conversations.toLocaleString('en-US')} conversations / month`,
      );
    }
    const agency = DEFAULT_PLANS.find(
      (p: { slug: string }) => p.slug === 'agency',
    );
    expect(PLANS[2].features).toContain(
      `${agency.workspaces} client workspaces`,
    );
  });
});

describe('single-product plans', () => {
  it('charge and limit what the public pages show', () => {
    expect(SHOWN_PRODUCTS.map((p) => p.slug)).toEqual(
      PRODUCT_PLANS.map((p: { slug: string }) => p.slug),
    );
    for (const row of PRODUCT_PLANS) {
      const shown = SHOWN_PRODUCTS.find((p) => p.slug === row.slug)!;
      expect(shown.monthlyUsd * 100).toBe(row.cents);
      expect(shown.features[0]).toBe(`Up to ${row.agents} team members`);
      expect(normalizeModules(row.modules)).toEqual(row.modules);
    }
  });

  it('open only their product', () => {
    const open = (path: string, modules: string[] | null) =>
      allows(modules, modulesForPath(path));
    expect(open('/pos/sales', ['pos'])).toBe(true);
    expect(open('/POS/sales/', ['crm'])).toBe(false);
    expect(open('/conversations', ['pos'])).toBe(false);
    // Team chat uploads and shared pages stay open.
    expect(open('/conversations/upload', ['pos'])).toBe(true);
    expect(open('/contacts', ['pos'])).toBe(true);
    expect(open('/campaigns', ['inbox'])).toBe(false);
    expect(open('/campaigns/sms-providers', ['inbox'])).toBe(true);
    expect(open('/v1/conversations/1/messages', ['crm'])).toBe(false);
    expect(open('/pos/sales', null)).toBe(true);
  });
});

describe('syncAgencyWithPlan', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('suspends only agencies that came from a plan', async () => {
    const client = {
      query: vi.fn(async (..._args: unknown[]) => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.spyOn(pool, 'connect').mockResolvedValue(client);
    const query = vi
      .spyOn(pool, 'query')
      .mockResolvedValue({ rows: [], rowCount: 1 });
    await syncAgencyWithPlan('t1', 0);
    const update = query.mock.calls.find(([sql]) =>
      String(sql).includes("'suspended'"),
    );
    expect(update?.[0]).toContain('AND from_plan');
    expect(update?.[1]).toEqual(['t1']);
  });
});
