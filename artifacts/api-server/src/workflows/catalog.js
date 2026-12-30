'use strict';

/**
 * workflows/catalog.js — the triggers and steps a workflow can use.
 * Each field: { key, label, type: text|textarea|number|select|tag|pipeline|stage|calendar|agent|channel, required?, options? }
 */

const TRIGGERS = {
  'contact.created': {
    label: 'Contact created',
    group: 'Contacts',
    fields: [],
  },
  'contact.tag_added': {
    label: 'Tag added to a contact',
    group: 'Contacts',
    fields: [{ key: 'tag', label: 'Tag', type: 'tag', required: true }],
  },
  'contact.tag_removed': {
    label: 'Tag removed from a contact',
    group: 'Contacts',
    fields: [{ key: 'tag', label: 'Tag', type: 'tag', required: true }],
  },
  'opportunity.created': {
    label: 'Deal created',
    group: 'CRM',
    fields: [
      {
        key: 'pipeline_id',
        label: 'Pipeline (any if empty)',
        type: 'pipeline',
      },
    ],
  },
  'opportunity.stage_changed': {
    label: 'Deal moved to a stage',
    group: 'CRM',
    fields: [
      { key: 'pipeline_id', label: 'Pipeline', type: 'pipeline' },
      { key: 'stage_id', label: 'Stage (any if empty)', type: 'stage' },
    ],
  },
  'opportunity.won': {
    label: 'Deal won',
    group: 'CRM',
    fields: [
      {
        key: 'pipeline_id',
        label: 'Pipeline (any if empty)',
        type: 'pipeline',
      },
    ],
  },
  'opportunity.lost': {
    label: 'Deal lost',
    group: 'CRM',
    fields: [
      {
        key: 'pipeline_id',
        label: 'Pipeline (any if empty)',
        type: 'pipeline',
      },
    ],
  },
  'task.completed': { label: 'Task completed', group: 'CRM', fields: [] },
  'message.received': {
    label: 'Message received (SMS, WhatsApp, Messenger, Instagram)',
    group: 'Conversations',
    fields: [
      { key: 'channel', label: 'Channel (any if empty)', type: 'channel' },
    ],
  },
  'lead.received': {
    label: 'Facebook lead form submitted',
    group: 'Marketing',
    fields: [],
  },
  'appointment.booked': {
    label: 'Appointment booked',
    group: 'Calendars',
    fields: [
      {
        key: 'calendar_id',
        label: 'Calendar (any if empty)',
        type: 'calendar',
      },
    ],
  },
  'payment.received': {
    label: 'Payment received',
    group: 'Payments',
    fields: [],
  },
  'form.submitted': {
    label: 'Site form submitted',
    group: 'Sites',
    fields: [{ key: 'form', label: 'Form name (any if empty)', type: 'text' }],
  },
  manual: {
    label: 'Started by hand (or from another workflow)',
    group: 'Other',
    fields: [],
  },
};

const STEPS = {
  send_email: {
    label: 'Send email',
    group: 'Messages',
    fields: [
      { key: 'subject', label: 'Subject', type: 'text', required: true },
      { key: 'body', label: 'Message', type: 'textarea', required: true },
    ],
  },
  send_sms: {
    label: 'Send SMS',
    group: 'Messages',
    fields: [
      { key: 'text', label: 'Message', type: 'textarea', required: true },
    ],
  },
  ai_call: {
    label: 'Call with the AI agent',
    group: 'Messages',
    fields: [{ key: 'interest', label: 'What they asked about', type: 'text' }],
  },
  notify_staff: {
    label: 'Email a team member',
    group: 'Messages',
    fields: [
      { key: 'to', label: 'Who', type: 'agent', required: true },
      { key: 'subject', label: 'Subject', type: 'text', required: true },
      { key: 'body', label: 'Message', type: 'textarea', required: true },
    ],
  },
  add_tag: {
    label: 'Add tag',
    group: 'Contacts',
    fields: [{ key: 'tag', label: 'Tag', type: 'tag', required: true }],
  },
  remove_tag: {
    label: 'Remove tag',
    group: 'Contacts',
    fields: [{ key: 'tag', label: 'Tag', type: 'tag', required: true }],
  },
  create_opportunity: {
    label: 'Create deal',
    group: 'CRM',
    fields: [
      {
        key: 'pipeline_id',
        label: 'Pipeline (first if empty)',
        type: 'pipeline',
      },
      { key: 'stage_id', label: 'Stage (first if empty)', type: 'stage' },
      { key: 'name', label: 'Deal name', type: 'text' },
      { key: 'value', label: 'Value', type: 'number' },
    ],
  },
  move_opportunity: {
    label: 'Move deal to a stage',
    group: 'CRM',
    fields: [
      {
        key: 'pipeline_id',
        label: 'Pipeline',
        type: 'pipeline',
        required: true,
      },
      { key: 'stage_id', label: 'Stage', type: 'stage', required: true },
    ],
  },
  set_opportunity_status: {
    label: 'Mark deal won or lost',
    group: 'CRM',
    fields: [
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        required: true,
        options: [
          ['won', 'Won'],
          ['lost', 'Lost'],
          ['open', 'Reopen'],
        ],
      },
    ],
  },
  create_task: {
    label: 'Create task',
    group: 'CRM',
    fields: [
      { key: 'title', label: 'Task', type: 'text', required: true },
      { key: 'due_in_hours', label: 'Due in (hours)', type: 'number' },
      {
        key: 'assign_to',
        label: 'Assign to (deal owner if empty)',
        type: 'agent',
      },
    ],
  },
  webhook: {
    label: 'Send to a webhook',
    group: 'Other',
    fields: [{ key: 'url', label: 'HTTPS URL', type: 'text', required: true }],
  },
  wait: {
    label: 'Wait',
    group: 'Flow',
    fields: [
      { key: 'amount', label: 'Amount', type: 'number', required: true },
      {
        key: 'unit',
        label: 'Unit',
        type: 'select',
        required: true,
        options: [
          ['minutes', 'Minutes'],
          ['hours', 'Hours'],
          ['days', 'Days'],
        ],
      },
    ],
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
        options: [
          ['has_tag', 'Contact has tag'],
          ['not_has_tag', 'Contact doesn’t have tag'],
          ['has_email', 'Contact has an email'],
          ['has_phone', 'Contact has a phone number'],
          ['deal_value_at_least', 'Deal value is at least'],
          ['deal_open', 'Deal is still open'],
        ],
      },
      { key: 'value', label: 'Value (tag or amount)', type: 'text' },
    ],
  },
};

const MERGE_TAGS = [
  ['{{contact.first_name}}', 'Contact first name'],
  ['{{contact.name}}', 'Contact full name'],
  ['{{contact.email}}', 'Contact email'],
  ['{{contact.phone}}', 'Contact phone'],
  ['{{deal.name}}', 'Deal name'],
  ['{{deal.value}}', 'Deal value'],
  ['{{deal.stage}}', 'Deal stage'],
  ['{{workspace.name}}', 'Your business name'],
];

/** Starting points shown when creating a workflow. */
const TEMPLATES = [
  {
    key: 'welcome',
    name: 'Welcome new contacts',
    description: 'Tag every new contact and send a welcome email.',
    trigger: { type: 'contact.created', filters: {} },
    steps: [
      { type: 'add_tag', config: { tag: 'new' } },
      { type: 'condition', config: { check: 'has_email' } },
      {
        type: 'send_email',
        config: {
          subject: 'Welcome to {{workspace.name}}',
          body: 'Hi {{contact.first_name}},\n\nThanks for getting in touch. Reply to this email any time.\n\n{{workspace.name}}',
        },
      },
    ],
  },
  {
    key: 'lead_to_deal',
    name: 'Facebook lead → deal and follow-up task',
    description:
      'Every new Facebook lead becomes a deal with a call-back task for tomorrow.',
    trigger: { type: 'lead.received', filters: {} },
    steps: [
      { type: 'add_tag', config: { tag: 'facebook lead' } },
      { type: 'create_opportunity', config: { name: '{{contact.name}}' } },
      {
        type: 'create_task',
        config: { title: 'Call {{contact.name}}', due_in_hours: 24 },
      },
    ],
  },
  {
    key: 'won_thanks',
    name: 'Won deal → thank-you and customer tag',
    description:
      'When a deal is won, tag the contact as a customer and say thank you.',
    trigger: { type: 'opportunity.won', filters: {} },
    steps: [
      { type: 'add_tag', config: { tag: 'customer' } },
      {
        type: 'send_email',
        config: {
          subject: 'Thank you, {{contact.first_name}}!',
          body: 'Hi {{contact.first_name}},\n\nThank you for choosing {{workspace.name}}. We’re here if you need anything.',
        },
      },
      { type: 'wait', config: { amount: 7, unit: 'days' } },
      {
        type: 'send_email',
        config: {
          subject: 'How is everything?',
          body: 'Hi {{contact.first_name}}, just checking that everything is going well. Reply with any questions.',
        },
      },
    ],
  },
  {
    key: 'booking_reminder',
    name: 'Appointment booked → SMS confirmation',
    description: 'Text the customer as soon as they book.',
    trigger: { type: 'appointment.booked', filters: {} },
    steps: [
      { type: 'condition', config: { check: 'has_phone' } },
      {
        type: 'send_sms',
        config: {
          text: 'Hi {{contact.first_name}}, your booking with {{workspace.name}} is confirmed. Reply if you need to change it.',
        },
      },
    ],
  },
];

module.exports = { TRIGGERS, STEPS, MERGE_TAGS, TEMPLATES };
