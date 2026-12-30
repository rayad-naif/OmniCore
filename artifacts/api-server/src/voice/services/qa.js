'use strict';
/* Shadow QA + CRM sync, run after each call ends:
     1. Grade the call (score, sentiment, outcome, summary, next steps,
        coaching) with the account's OpenAI key, or the workspace's AI.
     2. Find or create the OmniCore contact by caller number. The call then
        shows on that contact.
     3. Tag the contact with the outcome.
     4. Move the contact's deal to the pipeline stage mapped to the outcome,
        with the summary as a note.
   Failures are stored on the call and retried by the sweep (max 5 tries). */
const { OUTCOMES } = require('./provisioner');

const MAX_ATTEMPTS = 5;

const GRADE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'score',
    'sentiment',
    'outcome',
    'summary',
    'nextSteps',
    'coaching',
    'callerName',
    'callerEmail',
    'flags',
  ],
  properties: {
    score: {
      type: 'integer',
      description: '0-100 quality of the AI agent on this call',
    },
    sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative'] },
    outcome: { type: 'string', enum: OUTCOMES },
    summary: {
      type: 'string',
      description: '2-4 sentence summary for the CRM',
    },
    nextSteps: { type: 'array', items: { type: 'string' } },
    coaching: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific prompt/behaviour fixes for the AI agent',
    },
    callerName: {
      type: 'string',
      description: 'Caller full name if stated, else empty',
    },
    callerEmail: {
      type: 'string',
      description: 'Caller email if stated, else empty',
    },
    flags: {
      type: 'array',
      items: {
        type: 'string',
        enum: [
          'hallucination',
          'rude',
          'missed_booking',
          'escalation_needed',
          'compliance',
          'caller_frustrated',
          'none',
        ],
      },
    },
  },
};

const GRADER_SYSTEM = [
  'You are a strict QA analyst for an AI phone receptionist/sales/support team.',
  'Grade the AI agent (not the caller). 90+ = flawless, 70-89 = good with minor issues, 50-69 = noticeable problems, <50 = failed the caller.',
  'Penalize: invented facts or prices, ignoring the caller, long rambling answers, failing to book when the caller wanted to, failing to escalate when needed.',
  'Choose the single best outcome. Use "voicemail" for answering machines and "spam" for robocalls/sales pitches.',
  'Write the summary for a busy business owner reading the CRM.',
].join('\n');

function transcriptText(call) {
  if (call.fullTranscript) return call.fullTranscript.slice(-30000);
  return (call.transcript || [])
    .map(
      (l) =>
        (l.role === 'caller'
          ? 'Caller'
          : 'AI' + (l.agent ? ' (' + l.agent + ')' : '')) +
        ': ' +
        l.text,
    )
    .join('\n')
    .slice(-30000);
}

function noteBody(call, grade, dep) {
  const lines = [
    '📞 AI call ' +
      (call.direction || 'inbound') +
      ' - ' +
      (dep.name || '') +
      ' (' +
      new Date(call.createdAt).toLocaleString('en-US', {
        timeZone: (dep.agent && dep.agent.timezone) || 'UTC',
      }) +
      ')',
    grade
      ? 'Outcome: ' +
        grade.outcome.replace(/_/g, ' ') +
        ' | Sentiment: ' +
        grade.sentiment +
        ' | QA score: ' +
        grade.score +
        '/100'
      : '',
    '',
    'Summary: ' + ((grade && grade.summary) || call.summary || '(none)'),
    grade && grade.nextSteps.length
      ? '\nNext steps:\n- ' + grade.nextSteps.join('\n- ')
      : '',
    call.recordingUrl ? '\nRecording: ' + call.recordingUrl : '',
  ];
  return lines
    .filter((l) => l !== '')
    .join('\n')
    .slice(0, 4000);
}

/** Fits an AI answer to the grade the app stores, whatever is missing. */
function cleanGrade(g) {
  const list = (v) =>
    (Array.isArray(v) ? v : [])
      .map((x) => String(x).slice(0, 500))
      .slice(0, 10);
  const props = GRADE_SCHEMA.properties;
  return {
    score: Math.max(0, Math.min(100, Math.round(Number(g.score) || 0))),
    sentiment: props.sentiment.enum.includes(g.sentiment)
      ? g.sentiment
      : 'neutral',
    outcome: OUTCOMES.includes(g.outcome) ? g.outcome : 'other',
    summary: String(g.summary || '').slice(0, 2000),
    nextSteps: list(g.nextSteps),
    coaching: list(g.coaching),
    callerName: String(g.callerName || '').slice(0, 120),
    callerEmail: String(g.callerEmail || '').slice(0, 200),
    flags: list(g.flags).filter(
      (f) => f !== 'none' && props.flags.items.enum.includes(f),
    ),
  };
}

/** Reads the JSON object out of a model's text answer. */
function parseGrade(text) {
  const s = String(text || '');
  let g = null;
  try {
    g = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
  } catch {
    /* handled below */
  }
  if (!g || typeof g !== 'object' || !g.outcome)
    throw new Error('The AI did not return a grade');
  return cleanGrade(g);
}

function createQaService(ctx) {
  const { store, agencySvc, openai } = ctx;

  async function grade(agency, call, tenantId) {
    const k = agencySvc.keys(agency);
    const text = transcriptText(call);
    if (text.trim().length < 20) {
      return {
        score: 0,
        sentiment: 'neutral',
        outcome:
          call.endedReason && /voicemail/i.test(call.endedReason)
            ? 'voicemail'
            : 'other',
        summary: 'No conversation took place.',
        nextSteps: [],
        coaching: [],
        callerName: '',
        callerEmail: '',
        flags: ['none'],
      };
    }
    if (k.openaiKey)
      return cleanGrade(
        await openai.client(k.openaiKey).json({
          system: GRADER_SYSTEM,
          user: 'Call transcript:\n' + text,
          schema: GRADE_SCHEMA,
          name: 'call_grade',
        }),
      );
    // No OpenAI key: use the AI this workspace already has.
    const { getProvider, resolveAiConfig } = require('../../lib/ai/providers');
    const cfg = await resolveAiConfig(tenantId);
    if (!cfg.apiKey) return null;
    const ai = getProvider(cfg.provider);
    const r = await ai.turn({
      apiKey: cfg.apiKey,
      model: cfg.model,
      system:
        GRADER_SYSTEM +
        '\nAnswer with one JSON object only, matching this JSON schema:\n' +
        JSON.stringify(GRADE_SCHEMA),
      messages: [ai.userMessage('Call transcript:\n' + text)],
      tools: [],
    });
    return parseGrade(r.text);
  }

  async function syncCrm(dep, call, g) {
    const number = call.customer && call.customer.number;
    if (!number) return { skipped: 'no caller ID' };
    const crm = await agencySvc.crmFor(dep);
    const contact = await crm.upsertContact({
      phone: number,
      name: (g && g.callerName) || (call.customer && call.customer.name) || '',
      email: (g && g.callerEmail) || '',
    });
    const tags = ['ai-call'];
    if (g) tags.push('ai-' + g.outcome.replace(/_/g, '-'));
    await crm.addTags(contact.id, tags);

    const p = dep.pipeline || {};
    const stageId = g && p.pipelineId && p.stages && p.stages[g.outcome];
    let opportunityId = '';
    if (stageId) {
      // The pipeline or stage may have been removed since setup.
      const pipe = (await crm.listPipelines()).find(
        (x) => x.id === p.pipelineId,
      );
      if (pipe && pipe.stages.some((s) => s.id === stageId)) {
        const deal = await crm.upsertDeal({
          contactId: contact.id,
          pipelineId: p.pipelineId,
          stageId,
          name: (contact.name || number) + ' - AI call',
          note: noteBody(call, g, dep),
        });
        opportunityId = deal.id;
      }
    }
    return { contactId: contact.id, opportunityId };
  }

  async function processCall(callId) {
    const call = await store.get('calls', callId);
    if (!call || call.status !== 'ended') return null;
    if (call.sync && call.sync.state === 'done') return call.sync;
    const attempts = ((call.sync && call.sync.attempts) || 0) + 1;
    await store.patch('calls', callId, {
      'sync.state': 'running',
      'sync.attempts': attempts,
      'sync.at': new Date().toISOString(),
    });
    try {
      const agency = await store.get('agencies', call.companyId);
      const dep = await store.get('deployments', call.locationId);
      if (!agency || !dep) throw new Error('Company or deployment missing');
      let g = call.grade || null;
      if (!g) {
        try {
          g = await grade(agency, call, dep.tenantId);
        } catch (e) {
          // Try again later, but never lose the contact over a missing grade.
          if (attempts < MAX_ATTEMPTS) throw e;
          await store.log(
            call.companyId,
            'call.grade_error',
            e.message.slice(0, 200),
            { locationId: call.locationId, callId },
          );
        }
        if (g)
          await store.patch('calls', callId, { grade: g }, { inc: { seq: 1 } });
      }
      // Alerts from the grade (raised once, before the CRM work).
      if (g && !call.qaAlerted && ctx.automation) {
        for (const text of ctx.automation.qaAlerts(dep, g))
          await ctx.automation.raise(callId, 'qa', text);
        await store.patch('calls', callId, { qaAlerted: true });
      }
      const crm = await syncCrm(dep, call, g);
      const fresh = await store.get('calls', callId);
      let sms = (call.sync && call.sync.sms) || '';
      if (!sms && ctx.automation) {
        try {
          sms = await ctx.automation.sendFollowUp(dep, fresh, g, crm.contactId);
        } catch (e) {
          sms = 'error: ' + e.message.slice(0, 120);
        }
      }
      const sync = {
        state: 'done',
        attempts,
        at: new Date().toISOString(),
        contactId: crm.contactId || '',
        opportunityId: crm.opportunityId || '',
        skipped: crm.skipped || '',
        sms,
      };
      await store.patch('calls', callId, { sync }, { inc: { seq: 1 } });
      await store.log(
        call.companyId,
        'call.synced',
        (g ? g.outcome + ' (' + g.score + ')' : 'synced') +
          (crm.skipped ? ' - ' + crm.skipped : ''),
        { locationId: call.locationId, callId },
      );
      return sync;
    } catch (e) {
      const state = attempts >= MAX_ATTEMPTS ? 'failed' : 'queued';
      await store.patch('calls', callId, {
        'sync.state': state,
        'sync.error': e.message.slice(0, 300),
      });
      await store.log(
        call.companyId,
        'call.sync_error',
        e.message.slice(0, 200),
        { locationId: call.locationId, callId },
      );
      return { state, error: e.message };
    }
  }

  // Calls waiting for QA/CRM sync, across every agency and sub-account.
  // A failed attempt waits 5 minutes before the next one, so the 5 tries are
  // spread out instead of burned in one sweep.
  async function retryQueued(limit) {
    const cutoff = Date.now() - 5 * 60e3;
    const ready = (c) =>
      !(c.sync && c.sync.at) || Date.parse(c.sync.at) < cutoff;
    const docs = (
      await store.find(
        'calls',
        { 'sync.state': 'queued', status: 'ended' },
        { limit: (limit || 25) * 4 },
      )
    )
      .filter(ready)
      .slice(0, limit || 25);
    // Also pick up runs that died mid-way (serverless timeouts).
    const stuck = await store.find(
      'calls',
      { 'sync.state': 'running' },
      { limit: 25 },
    );
    const all = docs.concat(stuck.filter(ready));
    for (const c of all) await processCall(c._id);
    return all.length;
  }

  return { grade, syncCrm, processCall, retryQueued, GRADE_SCHEMA };
}

module.exports = { createQaService, GRADE_SCHEMA, noteBody, parseGrade };
