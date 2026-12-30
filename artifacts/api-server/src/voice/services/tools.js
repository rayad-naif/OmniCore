'use strict';
/* Vapi "tool-calls" for the Sales and Support agents. Results are short,
   speakable strings: the agent reads them, so no JSON blobs or URLs. */

function parseArgs(a) {
  if (!a) return {};
  if (typeof a === 'string') {
    try {
      return JSON.parse(a);
    } catch {
      return {};
    }
  }
  return a;
}

function fmtSlot(iso, tz) {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    timeZone: tz,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const time = require('../../calendars/time');

const digits = (v) => String(v || '').replace(/\D/g, '');
/** The business's time zone; settings are typed by hand, so check it. */
const zoneOf = (agent) =>
  time.isValidZone(agent && agent.timezone)
    ? agent.timezone
    : 'America/New_York';

function createToolService(ctx) {
  const { store, agencySvc } = ctx;

  const handlers = {
    async check_availability(args, env) {
      const a = env.dep.agent || {};
      if (!a.calendarId || !(await env.crm.calendar(a.calendarId)))
        return "No booking calendar is connected. Collect the caller's preferred times and tell them the office will confirm.";
      const tz = zoneOf(a);
      const days = Math.min(14, Math.max(1, Number(args.days) || 5));
      let start = /^\d{4}-\d{2}-\d{2}$/.test(args.from_date || '')
        ? time.zonedToUtc(args.from_date, '00:00', tz).getTime()
        : Date.now();
      if (!Number.isFinite(start) || start < Date.now()) start = Date.now();
      const slots = await env.crm.freeSlots(
        a.calendarId,
        new Date(start),
        new Date(start + days * 86400e3),
      );
      if (!slots.length)
        return 'There are no open times in the next ' + days + ' days.';
      // Offer a spread: first few slots of up to 3 different days.
      const picked = [];
      const perDay = {};
      for (const s of slots) {
        const day = time.dateIn(new Date(s), tz);
        if (!perDay[day] && Object.keys(perDay).length >= 3) break;
        perDay[day] = (perDay[day] || 0) + 1;
        if (perDay[day] <= 2) picked.push(s);
      }
      return (
        'Open times (use the exact ISO value when booking): ' +
        picked.map((s) => fmtSlot(s, tz) + ' [' + s + ']').join('; ')
      );
    },

    async book_appointment(args, env) {
      const a = env.dep.agent || {};
      const tz = zoneOf(a);
      if (!a.calendarId || !(await env.crm.calendar(a.calendarId)))
        return 'Booking is not available. Tell the caller the office will call to confirm the time.';
      if (!args.start_time || !Number.isFinite(Date.parse(args.start_time)))
        return 'That time is not valid. Run check_availability and use one of the exact times.';
      const start = new Date(args.start_time).toISOString();
      const done =
        'Booked for ' + fmtSlot(start, tz) + '. Confirm this with the caller.';
      // The voice service may send the same request twice.
      if (env.call.booked && env.call.booked.at === start) return done;
      const contact = await env.crm.upsertContact({
        phone: (env.call.customer && env.call.customer.number) || '',
        name: args.name || 'Caller',
        email: args.email,
      });
      let appt;
      try {
        appt = await env.crm.book({
          calendarId: a.calendarId,
          start,
          contact,
          name: args.name,
          timezone: tz,
          notes: [
            'Booked by the AI phone agent.',
            args.address
              ? 'Address: ' + String(args.address).slice(0, 200)
              : '',
            args.notes ? String(args.notes).slice(0, 2000) : '',
          ]
            .filter(Boolean)
            .join('\n'),
        });
      } catch (e) {
        if (e.status !== 409) throw e;
        return 'That time is not open. Run check_availability again and offer one of the exact times.';
      }
      await store.patch(
        'calls',
        env.call._id,
        {
          booked: { at: start, contactId: contact.id, appointmentId: appt.id },
        },
        { inc: { seq: 1 } },
      );
      return appt.status === 'pending'
        ? 'Requested for ' +
            fmtSlot(start, tz) +
            '. Tell the caller the office will confirm it shortly.'
        : done;
    },

    async lookup_customer(args, env) {
      const phone = String(
        args.phone || (env.call.customer && env.call.customer.number) || '',
      ).trim();
      if (!phone)
        return 'No phone number to look up. Ask for the name and address on the account.';
      const c = await env.crm.findByPhone(phone);
      if (!c)
        return 'No customer record found for that number. Ask for the name and address on the account.';
      // Caller ID identifies the caller; a number they only say out loud does
      // not, so don't read that person's details back.
      const own =
        digits(phone) === digits(env.call.customer && env.call.customer.number);
      if (!own)
        return 'There is a customer record for that number. Ask the caller for the name on it, and do not share any details from it.';
      const next = await env.crm.nextAppointment(c.id);
      return (
        'Found customer ' +
        (c.name && c.name !== c.phone ? c.name : 'without a name on file') +
        (c.tags && c.tags.length
          ? '. Tags: ' + c.tags.slice(0, 5).join(', ')
          : '') +
        (next
          ? '. Next appointment: ' +
            (next.calendar_name ? next.calendar_name + ' on ' : '') +
            fmtSlot(next.starts_at, zoneOf(env.dep.agent))
          : '. No upcoming appointment') +
        '.'
      );
    },

    async mark_do_not_call(args, env) {
      const phone = (env.call.customer && env.call.customer.number) || '';
      await env.crm.markDoNotCall(phone);
      await store.log(env.dep.companyId, 'lead.do_not_call', phone, {
        locationId: env.dep._id,
      });
      return 'Done. Confirm they will not be called again, thank them, and end the call.';
    },

    async create_support_ticket(args, env) {
      const urgency = ['low', 'normal', 'high', 'emergency'].includes(
        args.urgency,
      )
        ? args.urgency
        : 'normal';
      const contact = await env.crm.upsertContact({
        phone: (env.call.customer && env.call.customer.number) || '',
        name: env.call.customer?.number ? '' : 'Caller (hidden number)',
      });
      await env.crm.createTicket({
        contactId: contact.id,
        issue: args.issue,
        urgency,
      });
      await env.crm.addTags(contact.id, [
        'ai-support-ticket',
        'urgency-' + urgency,
      ]);
      await store.patch(
        'calls',
        env.call._id,
        { ticket: { urgency, issue: String(args.issue || '').slice(0, 500) } },
        { inc: { seq: 1 } },
      );
      return (
        'Ticket created with ' +
        urgency +
        ' priority. Tell the caller the team will follow up' +
        (urgency === 'emergency' ? ' right away.' : ' within one business day.')
      );
    },
  };

  // Returns Vapi's expected { results: [{ toolCallId, result }] }.
  async function handle(dep, msg) {
    const list = msg.toolCallList || msg.toolWithToolCallList || [];
    const call = (msg.call &&
      msg.call.id &&
      (await store.get('calls', msg.call.id))) || {
      _id: msg.call && msg.call.id,
      customer: (msg.call && msg.call.customer) || {},
    };
    let crm = null;
    const results = [];
    for (const item of list) {
      const tc = item.toolCall || item;
      const fn = tc.function || {};
      const name = fn.name || tc.name;
      const id = tc.id;
      const h = handlers[name];
      let result;
      try {
        if (!h) result = 'Unknown tool ' + name;
        else {
          if (!crm) crm = await agencySvc.crmFor(dep);
          result = await h(parseArgs(fn.arguments || tc.arguments), {
            dep,
            call,
            crm,
          });
        }
      } catch (e) {
        result =
          'That did not work (' +
          e.message.slice(0, 120) +
          '). Apologize and offer a callback from the team.';
        await store.log(
          dep.companyId,
          'tool.error',
          name + ': ' + e.message.slice(0, 200),
          { locationId: dep._id },
        );
      }
      results.push({ toolCallId: id, name, result });
    }
    return { results };
  }

  return { handle, handlers };
}

module.exports = { createToolService };
