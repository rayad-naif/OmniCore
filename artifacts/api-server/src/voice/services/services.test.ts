import { describe, expect, it, vi } from 'vitest';

const { createToolService } = require('./tools.js');
const { parseGrade } = require('./qa.js');
const { createAutomation, normalizeOutbound } = require('./automation.js');
const agents = require('./agents.js');
const { nativeLocationId } = require('../crm.js');

const SLOT = '2027-01-04T15:00:00.000Z';

function setup(crm: Record<string, unknown>, call: Record<string, unknown>) {
  const store = {
    get: async () => call,
    patch: vi.fn(async () => null),
    log: vi.fn(async () => null),
  };
  const tools = createToolService({
    store,
    agencySvc: { crmFor: async () => crm },
  });
  const run = async (name: string, args: unknown) =>
    (
      await tools.handle(
        { _id: 'd', companyId: 'c', agent: { calendarId: 'cal' } },
        {
          call: { id: 'call' },
          toolCallList: [{ id: 't', function: { name, arguments: args } }],
        },
      )
    ).results[0].result as string;
  return { run, store };
}

describe('phone agent tools on OmniCore data', () => {
  const caller = { _id: 'call', customer: { number: '+15125551234' } };

  it('offers at most two times on each of three days', async () => {
    const slots = ['04', '05', '06', '07'].flatMap((d) =>
      ['15', '16', '17'].map((h) => `2027-01-${d}T${h}:00:00.000Z`),
    );
    const { run } = setup(
      { calendar: async () => ({}), freeSlots: async () => slots },
      caller,
    );
    const out = await run('check_availability', {});
    expect(out.match(/\[/g)).toHaveLength(6);
    expect(out).toContain('10:00 AM [2027-01-04T15:00:00.000Z]');
    expect(out).not.toContain('2027-01-07');
  });

  it('asks for another time when the slot is taken, and never books twice', async () => {
    const book = vi.fn(async () => {
      throw Object.assign(new Error('taken'), { status: 409 });
    });
    const crm = {
      calendar: async () => ({}),
      upsertContact: async () => ({ id: 'v' }),
      book,
    };
    const { run } = setup(crm, caller);
    expect(await run('book_appointment', { start_time: SLOT })).toMatch(
      /not open/,
    );
    const again = setup(crm, { ...caller, booked: { at: SLOT } });
    expect(await again.run('book_appointment', { start_time: SLOT })).toMatch(
      /^Booked/,
    );
    expect(book).toHaveBeenCalledTimes(1);
  });

  it('keeps a customer private when the number is only spoken', async () => {
    const { run } = setup(
      {
        findByPhone: async () => ({ id: 'v', name: 'Dana Fox', tags: ['vip'] }),
        nextAppointment: async () => null,
      },
      caller,
    );
    expect(await run('lookup_customer', {})).toContain('Dana Fox');
    expect(await run('lookup_customer', { phone: '+15125550000' })).not.toMatch(
      /Dana|vip/,
    );
  });

  it('does not claim a Do Not Call request worked when it failed', async () => {
    const { run } = setup(
      {
        markDoNotCall: async () => {
          throw new Error('db down');
        },
      },
      caller,
    );
    expect(await run('mark_do_not_call', {})).toMatch(/did not work/);
  });
});

describe('speed-to-lead', () => {
  const place = async (isDoNotCall: () => Promise<boolean>) => {
    const lead = {
      _id: 'l',
      status: 'queued',
      phone: '+15125551234',
      attempts: 0,
    };
    const docs: Record<string, unknown> = {
      leads: lead,
      agencies: { status: 'active' },
      deployments: {
        _id: 'd',
        status: 'live',
        vapi: { assistantIds: { outbound: 'a' } },
        outbound: normalizeOutbound({
          consent: true,
          enabled: true,
          start: '00:00',
          end: '23:59',
          days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
        }),
      },
    };
    const createCall = vi.fn(async () => ({ id: 'call' }));
    const automation = createAutomation({
      store: {
        get: async (col: string) => docs[col],
        find: async () => [],
        patch: async (_c: string, _i: string, set: object) =>
          Object.assign(lead, set),
        log: async () => null,
      },
      agencySvc: { crmFor: async () => ({ isDoNotCall }), keys: () => ({}) },
      vapi: { client: () => ({ createCall }) },
    });
    await automation.placeCall('l');
    return { lead, createCall };
  };

  it('calls a lead, but never one on the Do Not Call list', async () => {
    expect((await place(async () => false)).createCall).toHaveBeenCalled();
    const blocked = await place(async () => true);
    expect(blocked.createCall).not.toHaveBeenCalled();
    expect(blocked.lead.status).toBe('skipped');
  });

  it('waits instead of calling when the list cannot be checked', async () => {
    const r = await place(async () => {
      throw new Error('db down');
    });
    expect(r.createCall).not.toHaveBeenCalled();
    expect(r.lead.status).toBe('queued');
  });
});

describe('grades and prompts', () => {
  it('reads a grade from fenced JSON and repairs bad fields', () => {
    const g = parseGrade(
      '```json\n{"score":140,"sentiment":"happy","outcome":"spam","flags":["none","rude","x"]}\n```',
    );
    expect(g).toMatchObject({
      score: 100,
      sentiment: 'neutral',
      outcome: 'spam',
      flags: ['rude'],
      nextSteps: [],
    });
    expect(() => parseGrade('Sorry, I cannot')).toThrow(/did not return/);
  });

  it('says calls may be recorded, once, and only when they are', () => {
    const first = (a: object) =>
      agents.firstMessage('receptionist', agents.normalizeAgent(a));
    expect(first({ businessName: 'Sparkle' })).toMatch(/may be recorded/);
    expect(first({ greeting: 'Hello!' })).toBe(
      'This call may be recorded. Hello!',
    );
    expect(first({ greeting: 'Hi, this line is recorded.' })).toBe(
      'Hi, this line is recorded.',
    );
    expect(first({ recordCalls: false })).not.toMatch(/recorded/);
  });

  it('gives each workspace a stable call center id', () => {
    expect(nativeLocationId('00000000-0000-0000-0000-00000000000A')).toMatch(
      /^oc[0-9a-f]{32}$/,
    );
  });
});
