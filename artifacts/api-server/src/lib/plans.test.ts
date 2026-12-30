import { afterEach, describe, expect, it, vi } from 'vitest';

const { pool } = require('./db.js');
const { DEFAULT_PLANS } = require('./plansRepo.js');
const { syncAgencyWithPlan } = require('./agencyPlan.js');

// Loaded by a variable path because the marketing site is another TypeScript
// project; its plans must match the ones customers are charged for.
const marketingPlans = '../../../marketing-site/src/lib/plans';
const { PLANS } = (await import(marketingPlans)) as {
  PLANS: { slug: string; monthlyUsd: number; features: string[] }[];
};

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
