import { describe, expect, it, vi } from 'vitest';

const {
  planUsage,
  conversationLimitReached,
  seatLimitError,
} = require('./planLimits.js');

const usageRow = (row: object) => vi.fn().mockResolvedValue({ rows: [row] });

describe('plan limits', () => {
  it('reports usage as numbers, with null for no limit', async () => {
    await expect(
      planUsage(
        usageRow({ seats: '2', conversations: '7', max_agents_allowed: 3 }),
        't1',
      ),
    ).resolves.toEqual({
      seats: 2,
      seatLimit: 3,
      conversations: 7,
      conversationLimit: null,
    });
  });

  it.each([
    ['99', 100, false],
    ['100', 100, true],
    ['5000', null, false],
  ])('conversations %s of %s: reached is %s', async (used, limit, reached) => {
    await expect(
      conversationLimitReached(
        usageRow({ conversations: used, conversation_limit: limit }),
        't1',
      ),
    ).resolves.toBe(reached);
  });

  const client = (limit: number | null, count: string) => ({
    query: vi.fn(async (sql: string) =>
      sql.includes('FOR UPDATE')
        ? { rows: [{ max_agents_allowed: limit }] }
        : { rows: [{ count }] },
    ),
  });

  it('refuses an invite when every seat is used', async () => {
    await expect(seatLimitError(client(3, '3'), 't1')).resolves.toMatch(
      /includes 3 team members/,
    );
    await expect(seatLimitError(client(3, '2'), 't1')).resolves.toBeNull();
    await expect(seatLimitError(client(null, '50'), 't1')).resolves.toBeNull();
  });
});
