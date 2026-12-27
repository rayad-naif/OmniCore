import { describe, expect, it } from 'vitest';

const svc = require('./service.js');
const engine = require('./engine.js');

describe('workflow definitions', () => {
  it('cleans triggers and steps', () => {
    expect(
      svc.cleanTrigger({
        type: 'contact.tag_added',
        filters: { tag: ' VIP ', junk: 1 },
      }),
    ).toEqual({ type: 'contact.tag_added', filters: { tag: 'vip' } });
    expect(svc.cleanTrigger({ type: 'nope' })).toEqual({
      type: '',
      filters: {},
    });
    const steps = svc.cleanSteps([
      { type: 'wait', config: { amount: '2', unit: 'days' } },
      { type: 'evil' },
      { type: 'webhook', config: { url: 'https://x.co', extra: 'x' } },
    ]);
    expect(steps.map((s: { type: string }) => s.type)).toEqual([
      'wait',
      'webhook',
    ]);
    expect(steps[0].config).toEqual({ amount: 2, unit: 'days' });
    expect(steps[1].config).toEqual({ url: 'https://x.co' });
  });
  it('explains what blocks turning a workflow on', () => {
    expect(svc.problems({ trigger: { type: '' }, steps: [] })).toEqual([
      'Choose a trigger',
      'Add at least one step',
    ]);
    const p = svc.problems({
      trigger: { type: 'contact.tag_added', filters: {} },
      steps: [
        { type: 'send_email', config: { subject: 'Hi' } },
        { type: 'webhook', config: { url: 'http://x.co' } },
        { type: 'wait', config: { amount: 400, unit: 'days' } },
      ],
    });
    expect(p).toContain('Trigger: fill in “Tag”');
    expect(p).toContain('Step 1 (Send email): fill in “Message”');
    expect(p).toContain('Step 2: the webhook URL must start with https://');
    expect(p).toContain('Step 3: wait between 1 minute and 365 days');
  });
  it('matches trigger filters', () => {
    expect(
      svc.matches({ filters: { tag: 'vip' } }, { data: { tag: 'vip' } }),
    ).toBe(true);
    expect(
      svc.matches({ filters: { tag: 'vip' } }, { data: { tag: 'other' } }),
    ).toBe(false);
    expect(svc.matches({ filters: {} }, { data: { stage_id: 'x' } })).toBe(
      true,
    );
    expect(
      svc.matches(
        { filters: { stage_id: 'a', pipeline_id: 'p' } },
        { data: { stage_id: 'a', pipeline_id: 'q' } },
      ),
    ).toBe(false);
  });
  it('converts waits', () => {
    expect(svc.waitMs({ amount: 2, unit: 'hours' })).toBe(7_200_000);
    expect(svc.waitMs({ amount: 1, unit: 'days' })).toBe(86_400_000);
  });
});

describe('workflow engine helpers', () => {
  const vars = {
    contact: {
      first_name: 'Ayesha',
      name: 'Ayesha Khan',
      email: 'a@x.com',
      phone: '',
      tags: ['vip'],
    },
    deal: { value_minor: 50000, status: 'open', name: 'Big <deal>' },
    workspace: { name: 'Atelier' },
  };
  it('fills merge tags and escapes them in email HTML', () => {
    expect(
      engine.render(
        'Hi {{contact.first_name}} from {{ workspace.name }}{{contact.unknown}}',
        vars,
      ),
    ).toBe('Hi Ayesha from Atelier');
    expect(engine.emailHtml('Deal: {{deal.name}}\n\nThanks', vars)).toBe(
      '<p style="margin:0 0 14px">Deal: Big &lt;deal&gt;</p><p style="margin:0 0 14px">Thanks</p>',
    );
  });
  it('checks conditions', () => {
    expect(engine.conditionMet({ check: 'has_tag', value: 'VIP' }, vars)).toBe(
      true,
    );
    expect(
      engine.conditionMet({ check: 'not_has_tag', value: 'vip' }, vars),
    ).toBe(false);
    expect(engine.conditionMet({ check: 'has_phone' }, vars)).toBe(false);
    expect(
      engine.conditionMet({ check: 'deal_value_at_least', value: '500' }, vars),
    ).toBe(true);
    expect(
      engine.conditionMet({ check: 'deal_value_at_least', value: '501' }, vars),
    ).toBe(false);
    expect(engine.conditionMet({ check: 'deal_open' }, vars)).toBe(true);
    expect(engine.conditionMet({ check: 'bogus' }, vars)).toBe(false);
  });
});
