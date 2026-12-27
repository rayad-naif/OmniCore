import { describe, expect, it } from 'vitest';
import { insertStep, missingFields, stepSummary } from './WorkflowsSection';

const catalog = {
  steps: {
    wait: {
      label: 'Wait',
      group: 'Flow',
      fields: [
        { key: 'amount', label: 'Amount', type: 'number', required: true },
      ],
    },
    add_tag: {
      label: 'Add tag',
      group: 'Contacts',
      fields: [{ key: 'tag', label: 'Tag', type: 'tag', required: true }],
    },
    condition: {
      label: 'Continue only if…',
      group: 'Flow',
      fields: [
        {
          key: 'check',
          label: 'Condition',
          type: 'select',
          required: true,
          options: [['has_tag', 'Contact has tag']] as [string, string][],
        },
      ],
    },
    move_opportunity: { label: 'Move deal', group: 'CRM', fields: [] },
  },
};

describe('workflow builder helpers', () => {
  it('summarises steps', () => {
    expect(
      stepSummary(
        { type: 'wait', config: { amount: 2, unit: 'days' } },
        catalog,
      ),
    ).toBe('Wait 2 days');
    expect(
      stepSummary(
        { type: 'wait', config: { amount: 1, unit: 'hours' } },
        catalog,
      ),
    ).toBe('Wait 1 hour');
    expect(
      stepSummary({ type: 'add_tag', config: { tag: 'vip' } }, catalog),
    ).toBe('Add tag “vip”');
    expect(
      stepSummary(
        { type: 'condition', config: { check: 'has_tag', value: 'vip' } },
        catalog,
      ),
    ).toBe('Only if: Contact has tag vip');
    expect(
      stepSummary(
        { type: 'move_opportunity', config: { stage_id: 's2' } },
        catalog,
        {
          pipelines: [
            { id: 'p', name: 'P', stages: [{ id: 's2', name: 'Won-ish' }] },
          ],
        },
      ),
    ).toBe('Move deal to Won-ish');
  });
  it('inserts steps and lists missing fields', () => {
    const a = { type: 'wait', config: {} };
    const b = { type: 'add_tag', config: {} };
    expect(insertStep([a], 0, b)).toEqual([b, a]);
    expect(insertStep([a], 1, b)).toEqual([a, b]);
    expect(missingFields(catalog.steps.add_tag, {})).toEqual(['Tag']);
    expect(missingFields(catalog.steps.add_tag, { tag: 'x' })).toEqual([]);
  });
});
