'use strict';

/**
 * voice/crm.js — the AI Call Center on OmniCore's own data.
 *
 * Everything a phone call needs to read or write for one workspace: contacts
 * (visitors), booking calendars, pipelines and deals, follow-up tasks, texts
 * through the inbox and the Do Not Call list. No outside CRM is involved.
 *
 *   createCrm({ store, tenantId }) → the functions below, bound to a workspace
 */

const { pool } = require('../lib/db');

const crm = () => require('../crm/service');
const calendars = () => require('../calendars/service');

const DNC_TAG = 'ai-do-not-call';
const digits = (v) => String(v || '').replace(/\D/g, '');

/** Every table and column the call center touches; each call is a no-op once done. */
async function ensureSchemas() {
  await crm().pipelinesSchema();
  await require('../campaigns/schema').ensureSchema();
  await require('../calendars/schema').ensureSchema();
}

/** The document id of a workspace's call center. */
const nativeLocationId = (tenantId) =>
  `oc${String(tenantId).replace(/-/g, '').toLowerCase()}`;

function createCrm({ store, tenantId }) {
  if (!tenantId) throw new Error('This call center has no workspace');

  // ── Contacts ───────────────────────────────────────────────────────────────
  /**
   * The contact with this number. Contacts typed in by hand or taken from a
   * form may lack the +1 or have punctuation, so digits are compared, and US
   * and Canadian numbers also match without the country code.
   */
  async function findByPhone(phone) {
    const d = digits(phone);
    if (d.length < 7) return null;
    await ensureSchemas();
    const forms = [d];
    if (d.length === 11 && d.startsWith('1')) forms.push(d.slice(1));
    const { rows } = await pool.query(
      `SELECT id, display_name AS name, email, phone, tags, sms_unsubscribed_at
         FROM visitors
        WHERE tenant_id = $1 AND phone IS NOT NULL
          AND regexp_replace(phone, '\\D', '', 'g') = ANY($2::text[])
        ORDER BY (phone = $3) DESC, last_seen_at DESC LIMIT 1`,
      [tenantId, forms, String(phone)],
    );
    return rows[0] || null;
  }

  async function contactById(id) {
    if (!id) return null;
    await ensureSchemas();
    const { rows } = await pool.query(
      `SELECT id, display_name AS name, email, phone, tags, sms_unsubscribed_at
         FROM visitors WHERE tenant_id = $1 AND id::text = $2`,
      [tenantId, String(id)],
    );
    return rows[0] || null;
  }

  /**
   * Finds or creates the caller. An existing contact only has blanks filled in:
   * a name or email heard on the phone never replaces what staff typed.
   */
  async function upsertContact({ phone = '', name = '', email = '' }) {
    await ensureSchemas();
    const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())
      ? String(email).trim().toLowerCase().slice(0, 200)
      : '';
    const cleanName = String(name || '')
      .trim()
      .slice(0, 120);
    let c = await findByPhone(phone);
    if (!c) {
      const id = await crm().findOrCreateContact(tenantId, {
        name: cleanName,
        phone,
        source: 'phone',
      });
      if (!id) throw new Error('No name or phone number to save');
      c = await contactById(id);
    }
    await pool.query(
      `UPDATE visitors SET
         display_name = CASE WHEN $2 <> '' AND (display_name IS NULL OR display_name IN ('', 'Visitor') OR display_name = phone)
                             THEN $2 ELSE display_name END,
         email = CASE WHEN $3 <> '' AND COALESCE(email, '') = '' THEN $3 ELSE email END,
         last_seen_at = NOW()
       WHERE id = $1`,
      [c.id, cleanName, mail],
    );
    return contactById(c.id);
  }

  async function addTags(contactId, tags) {
    const c = await contactById(contactId);
    if (!c) return;
    const next = crm().cleanTags([...tags, ...(c.tags || [])]);
    if (next.some((t) => !c.tags.includes(t)))
      await crm().setTags(tenantId, c.id, next);
  }

  // ── Do Not Call ────────────────────────────────────────────────────────────
  // Kept by number, apart from the contact, so deleting or editing a contact
  // never makes the number callable again. The tag shows it to staff, and
  // staff can add the tag by hand to stop calls.
  const dncId = (phone) => `${tenantId}:${digits(phone)}`;

  async function markDoNotCall(phone) {
    if (digits(phone).length < 7)
      throw new Error('The caller’s number is hidden');
    await store.put('dnc', {
      _id: dncId(phone),
      tenantId,
      phone,
      createdAt: new Date().toISOString(),
    });
    const c = await upsertContact({ phone });
    await addTags(c.id, [DNC_TAG]);
  }

  async function isDoNotCall(phone) {
    if (await store.get('dnc', dncId(phone))) return true;
    await ensureSchemas();
    const d = digits(phone);
    const forms = [d];
    if (d.length === 11 && d.startsWith('1')) forms.push(d.slice(1));
    const { rows } = await pool.query(
      `SELECT 1 FROM visitors
        WHERE tenant_id = $1 AND $3 = ANY(tags)
          AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = ANY($2::text[]) LIMIT 1`,
      [tenantId, forms, DNC_TAG],
    );
    return rows.length > 0;
  }

  // ── Calendars ──────────────────────────────────────────────────────────────
  async function listCalendars() {
    await ensureSchemas();
    return (await calendars().listCalendars(tenantId))
      .filter((c) => c.active)
      .map((c) => ({ id: c.id, name: c.name }));
  }

  async function calendar(id) {
    await ensureSchemas();
    const c = await calendars().getCalendar(tenantId, id);
    return c && c.active ? c : null;
  }

  /** Names of people on the calendar who never saved their working hours. */
  async function membersWithoutHours(cal) {
    const { rows } = await pool.query(
      `SELECT a.name FROM agents a
         LEFT JOIN calendar_staff_hours h ON h.agent_id = a.id
        WHERE a.tenant_id = $1 AND a.id = ANY($2::uuid[]) AND h.agent_id IS NULL`,
      [tenantId, cal.member_ids],
    );
    return rows.map((r) => r.name);
  }

  /** Open start times (ISO, UTC) between two dates. */
  async function freeSlots(calendarId, from, to) {
    const cal = await calendar(calendarId);
    if (!cal) return [];
    return (await calendars().calendarSlots(cal, from, to)).slots;
  }

  async function book({ calendarId, start, contact, name, timezone, notes }) {
    await ensureSchemas();
    return calendars().bookByPhone(tenantId, {
      calendar_id: calendarId,
      start,
      visitor_id: contact.id,
      name: name || contact.name || contact.phone,
      phone: contact.phone || '',
      email: contact.email || '',
      timezone,
      notes,
    });
  }

  async function nextAppointment(contactId) {
    await ensureSchemas();
    const { rows } = await pool.query(
      `SELECT a.starts_at, c.name AS calendar_name FROM appointments a
         LEFT JOIN calendars c ON c.id = a.calendar_id
        WHERE a.tenant_id = $1 AND a.visitor_id = $2
          AND a.status IN ('pending','confirmed') AND a.starts_at > NOW()
        ORDER BY a.starts_at LIMIT 1`,
      [tenantId, contactId],
    );
    return rows[0] || null;
  }

  // ── Pipelines, deals and tasks ─────────────────────────────────────────────
  async function listPipelines() {
    return (await crm().pipelines(tenantId)).map((p) => ({
      id: p.id,
      name: p.name,
      stages: p.stages.map((s) => ({ id: s.id, name: s.name })),
    }));
  }

  /** Moves the contact's open deal in the pipeline, or opens one. */
  async function upsertDeal({ contactId, pipelineId, stageId, name, note }) {
    await ensureSchemas();
    const { rows } = await pool.query(
      `SELECT id FROM crm_opportunities
        WHERE tenant_id = $1 AND visitor_id = $2 AND pipeline_id::text = $3 AND status = 'open'
        ORDER BY updated_at DESC LIMIT 1`,
      [tenantId, contactId, String(pipelineId)],
    );
    const deal = rows[0]
      ? await crm().updateOpportunity(tenantId, null, rows[0].id, {
          stage_id: stageId,
        })
      : await crm().createOpportunity(tenantId, null, {
          pipeline_id: pipelineId,
          stage_id: stageId,
          visitor_id: contactId,
          name,
          source: 'AI call',
        });
    if (note) await crm().addNote(tenantId, null, deal.id, note);
    return deal;
  }

  /** A follow-up task for the team, given to the workspace's first admin. */
  async function createTicket({ contactId, issue, urgency }) {
    await ensureSchemas();
    const { rows } = await pool.query(
      `SELECT id FROM agents WHERE tenant_id = $1 AND role = 'admin' AND is_active ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
    const hours = { emergency: 0, high: 4 }[urgency] ?? 24;
    return crm().createTask(tenantId, null, {
      title: `Phone request (${urgency}): ${String(issue || 'call the customer back').trim()}`,
      due_at: new Date(Date.now() + hours * 3600e3).toISOString(),
      visitor_id: contactId,
      assigned_to: rows[0]?.id,
    });
  }

  // ── Texts ──────────────────────────────────────────────────────────────────
  /**
   * Texts the contact through the workspace's SMS number. It goes through the
   * inbox, so the text and any reply show up there as a conversation.
   */
  async function sendSms(contactId, text) {
    const c = await contactById(contactId);
    if (!c || !c.phone) throw new Error('The contact has no phone number');
    if (c.sms_unsubscribed_at) throw new Error('The contact replied STOP');
    const { message } = await require('../channels/service').startConversation(
      tenantId,
      null,
      { to: c.phone, name: c.name, text },
    );
    if (message.delivery_status === 'failed')
      throw new Error(message.delivery_error || 'The text was not sent');
    return message;
  }

  async function workspace() {
    const { rows } = await pool.query(
      `SELECT company_name FROM tenants WHERE id = $1`,
      [tenantId],
    );
    return { name: rows[0]?.company_name || 'Workspace' };
  }

  return {
    tenantId,
    findByPhone,
    contactById,
    upsertContact,
    addTags,
    markDoNotCall,
    isDoNotCall,
    listCalendars,
    calendar,
    membersWithoutHours,
    freeSlots,
    book,
    nextAppointment,
    listPipelines,
    upsertDeal,
    createTicket,
    sendSms,
    workspace,
  };
}

/** Recent AI calls with one contact, for the contact's page. */
async function callsForContact(tenantId, contactId) {
  await require('./store').createPgStore().ensureSchema();
  const { rows } = await pool.query(
    `SELECT id, doc->>'createdAt' AS created_at, doc->>'direction' AS direction,
            (doc->>'durationSec')::numeric AS duration_sec,
            doc #>> '{grade,outcome}' AS outcome,
            COALESCE(doc #>> '{grade,summary}', doc->>'summary', '') AS summary
       FROM voice_docs
      WHERE col = 'calls' AND doc->>'tenantId' = $1 AND doc #>> '{sync,contactId}' = $2
      ORDER BY doc->>'createdAt' DESC LIMIT 20`,
    [String(tenantId), String(contactId)],
  );
  return rows.map((r) => ({
    ...r,
    duration_sec: r.duration_sec == null ? null : Number(r.duration_sec),
  }));
}

module.exports = {
  createCrm,
  callsForContact,
  nativeLocationId,
  ensureSchemas,
  DNC_TAG,
};
