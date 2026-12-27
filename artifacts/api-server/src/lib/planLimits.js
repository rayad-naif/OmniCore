'use strict';

/**
 * planLimits.js
 * What a workspace has used of its plan, and what happens at the limit:
 *  - team members: new invites are refused (see agents.controller.js);
 *  - monthly conversations: customers can still write in, but new chats go to
 *    people instead of the AI (see widgetSession.js). Messages are never lost.
 */

// A conversation counts once the customer has written something, so visitors
// who only open the chat window do not use up the plan. Months are in UTC.
const CONVERSATIONS_THIS_MONTH = `
  SELECT COUNT(*) FROM conversations c
   WHERE c.tenant_id = $1
     AND c.created_at >= date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
     AND EXISTS (SELECT 1 FROM messages m
                  WHERE m.conversation_id = c.id AND m.sender_type = 'visitor')`;

const ACTIVE_SEATS =
  'SELECT COUNT(*) FROM agents a WHERE a.tenant_id = $1 AND a.is_active = TRUE';

/** Usage and limits for a workspace. A null limit means no limit. */
async function planUsage(query, tenantId) {
  const { rows } = await query(
    `SELECT t.max_agents_allowed, t.conversation_limit,
            (${ACTIVE_SEATS}) AS seats,
            (${CONVERSATIONS_THIS_MONTH}) AS conversations
       FROM tenants t WHERE t.id = $1`,
    [tenantId],
  );
  const row = rows[0] || {};
  return {
    seats: Number(row.seats || 0),
    seatLimit: row.max_agents_allowed ?? null,
    conversations: Number(row.conversations || 0),
    conversationLimit: row.conversation_limit ?? null,
  };
}

async function conversationLimitReached(query, tenantId) {
  const { conversations, conversationLimit } = await planUsage(query, tenantId);
  return conversationLimit !== null && conversations >= conversationLimit;
}

/**
 * Checks for a free seat inside a transaction. Locking the workspace row makes
 * simultaneous invites wait for each other, so they cannot pass the limit.
 * Returns an error message, or null when there is room.
 */
async function seatLimitError(client, tenantId) {
  const { rows } = await client.query(
    'SELECT max_agents_allowed FROM tenants WHERE id = $1 FOR UPDATE',
    [tenantId],
  );
  const limit = rows[0]?.max_agents_allowed ?? null;
  if (limit === null) return null;
  const { rows: used } = await client.query(ACTIVE_SEATS, [tenantId]);
  if (Number(used[0].count) < limit) return null;
  return `Your plan includes ${limit} team member${limit === 1 ? '' : 's'}, and all places are used. Upgrade your plan or remove a team member to invite someone new.`;
}

module.exports = { planUsage, conversationLimitReached, seatLimitError };
