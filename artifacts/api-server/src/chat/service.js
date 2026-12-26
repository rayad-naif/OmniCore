'use strict';

/**
 * chat/service.js — internal team chat for staff.
 *
 *   chat_channels   public or private channels, and direct messages (kind 'dm', 2–8 people)
 *   chat_members    who is in a channel, when they last read it, muted
 *   chat_messages   messages and thread replies (parent_id), mentions, attachments
 *   chat_reactions  emoji reactions
 *
 * Public channels can be read and joined by anyone in the workspace. Private
 * channels and direct messages are visible to their members only, in the API
 * and in real-time events (sent to each member's personal socket room).
 */

const { pool } = require('../lib/db');

const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v) => UUID.test(String(v || ''));
const text = (v, max) =>
  String(v ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = pool
      .query(
        `CREATE TABLE IF NOT EXISTS chat_channels (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           kind       TEXT NOT NULL DEFAULT 'channel' CHECK (kind IN ('channel','dm')),
           name       TEXT NOT NULL DEFAULT '',
           topic      TEXT NOT NULL DEFAULT '',
           private    BOOLEAN NOT NULL DEFAULT false,
           dm_key     TEXT,
           archived   BOOLEAN NOT NULL DEFAULT false,
           created_by UUID,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_channel_name ON chat_channels (tenant_id, lower(name)) WHERE kind = 'channel';
         CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_dm_key ON chat_channels (tenant_id, dm_key) WHERE kind = 'dm';
         CREATE TABLE IF NOT EXISTS chat_members (
           channel_id   UUID NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
           agent_id     UUID NOT NULL,
           last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           muted        BOOLEAN NOT NULL DEFAULT false,
           PRIMARY KEY (channel_id, agent_id)
         );
         CREATE INDEX IF NOT EXISTS idx_chat_members_agent ON chat_members (agent_id);
         CREATE TABLE IF NOT EXISTS chat_messages (
           id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           channel_id  UUID NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
           agent_id    UUID,
           parent_id   UUID,
           body        TEXT NOT NULL DEFAULT '',
           mentions    UUID[] NOT NULL DEFAULT '{}',
           mention_all BOOLEAN NOT NULL DEFAULT false,
           attachments JSONB NOT NULL DEFAULT '[]',
           reply_count INTEGER NOT NULL DEFAULT 0,
           edited_at   TIMESTAMPTZ,
           deleted_at  TIMESTAMPTZ,
           created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_chat_messages ON chat_messages (channel_id, created_at DESC) WHERE parent_id IS NULL;
         CREATE INDEX IF NOT EXISTS idx_chat_replies ON chat_messages (parent_id, created_at) WHERE parent_id IS NOT NULL;
         CREATE TABLE IF NOT EXISTS chat_reactions (
           message_id UUID NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
           agent_id   UUID NOT NULL,
           emoji      TEXT NOT NULL,
           PRIMARY KEY (message_id, agent_id, emoji)
         );`,
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

// ── Access ───────────────────────────────────────────────────────────────────
async function channelFor(tenantId, agentId, channelId) {
  if (!isId(channelId)) return null;
  const { rows } = await pool.query(
    `SELECT c.*, (m.agent_id IS NOT NULL) AS is_member
       FROM chat_channels c LEFT JOIN chat_members m ON m.channel_id = c.id AND m.agent_id = $3
      WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenantId, channelId, agentId],
  );
  const c = rows[0];
  if (!c) return null;
  if ((c.private || c.kind === 'dm') && !c.is_member) return null; // invisible to others
  return c;
}

async function memberIds(channelId) {
  const { rows } = await pool.query(
    `SELECT agent_id FROM chat_members WHERE channel_id = $1`,
    [channelId],
  );
  return rows.map((r) => r.agent_id);
}

/** Who should get real-time events for a channel. */
async function audience(c) {
  if (c.kind === 'channel' && !c.private) {
    const { rows } = await pool.query(
      `SELECT id FROM agents WHERE tenant_id = $1 AND is_active`,
      [c.tenant_id],
    );
    return rows.map((r) => r.id);
  }
  return memberIds(c.id);
}

async function ensureGeneral(tenantId, agentId) {
  const { rows } = await pool.query(
    `INSERT INTO chat_channels (tenant_id, kind, name, topic, created_by) VALUES ($1,'channel','general','Company-wide announcements and chat',$2)
     ON CONFLICT (tenant_id, lower(name)) WHERE kind = 'channel' DO UPDATE SET name = chat_channels.name RETURNING id`,
    [tenantId, agentId],
  );
  // Someone opening chat for the first time sees the last week (or everything
  // since their account was created) as unread, so mentions are not lost.
  await pool.query(
    `INSERT INTO chat_members (channel_id, agent_id, last_read_at)
     SELECT $1, $2, GREATEST(a.created_at, NOW() - interval '7 days') FROM agents a WHERE a.id = $2
     ON CONFLICT DO NOTHING`,
    [rows[0].id, agentId],
  );
}

// ── Channels ─────────────────────────────────────────────────────────────────
/** The sidebar: channels I am in, my DMs, unread and mention counts. */
async function myChannels(tenantId, agentId) {
  await ensureGeneral(tenantId, agentId);
  const { rows } = await pool.query(
    `SELECT c.id, c.kind, c.name, c.topic, c.private, c.archived, c.last_message_at, m.muted, m.last_read_at,
            (SELECT count(*)::int FROM chat_messages x WHERE x.channel_id = c.id AND x.parent_id IS NULL AND x.deleted_at IS NULL
               AND x.created_at > m.last_read_at AND x.agent_id IS DISTINCT FROM $2) AS unread,
            (SELECT count(*)::int FROM chat_messages x WHERE x.channel_id = c.id AND x.deleted_at IS NULL AND x.created_at > m.last_read_at
               AND x.agent_id IS DISTINCT FROM $2 AND ($2 = ANY(x.mentions) OR x.mention_all)) AS mentions,
            CASE WHEN c.kind = 'dm' THEN (SELECT json_agg(json_build_object('id', a.id, 'name', a.name) ORDER BY a.name)
               FROM chat_members cm JOIN agents a ON a.id = cm.agent_id WHERE cm.channel_id = c.id AND cm.agent_id <> $2) END AS people
       FROM chat_channels c JOIN chat_members m ON m.channel_id = c.id AND m.agent_id = $2
      WHERE c.tenant_id = $1 AND NOT c.archived
      ORDER BY c.kind, c.last_message_at DESC`,
    [tenantId, agentId],
  );
  return rows;
}

/** Public channels anyone can join (for "Browse channels"). */
async function browse(tenantId, agentId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.topic, (SELECT count(*)::int FROM chat_members m WHERE m.channel_id = c.id) AS members,
            EXISTS (SELECT 1 FROM chat_members m WHERE m.channel_id = c.id AND m.agent_id = $2) AS joined
       FROM chat_channels c WHERE c.tenant_id = $1 AND c.kind = 'channel' AND NOT c.private AND NOT c.archived ORDER BY c.name`,
    [tenantId, agentId],
  );
  return rows;
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
function cleanName(n) {
  const v = String(n || '')
    .trim()
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/\s+/g, '-');
  if (!NAME.test(v))
    throw httpError(
      400,
      'Channel names use lower-case letters, numbers, - and _ (up to 40)',
    );
  return v;
}

async function validAgents(tenantId, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).filter(isId))];
  if (!list.length) return [];
  const { rows } = await pool.query(
    `SELECT id FROM agents WHERE tenant_id = $1 AND is_active AND id = ANY($2::uuid[])`,
    [tenantId, list],
  );
  return rows.map((r) => r.id);
}

async function createChannel(tenantId, agentId, b) {
  const name = cleanName(b.name);
  const members = await validAgents(tenantId, b.member_ids);
  try {
    const { rows } = await pool.query(
      `INSERT INTO chat_channels (tenant_id, kind, name, topic, private, created_by) VALUES ($1,'channel',$2,$3,$4,$5) RETURNING *`,
      [tenantId, name, text(b.topic, 250), Boolean(b.private), agentId],
    );
    for (const id of new Set([agentId, ...members]))
      await pool.query(
        `INSERT INTO chat_members (channel_id, agent_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [rows[0].id, id],
      );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw httpError(409, `#${name} already exists`);
    throw err;
  }
}

/** Opens (or reuses) a direct message with 1–7 other people. */
async function openDm(tenantId, agentId, otherIds) {
  const others = (await validAgents(tenantId, otherIds)).filter(
    (id) => id !== agentId,
  );
  if (!others.length) throw httpError(400, 'Choose who to message');
  if (others.length > 7)
    throw httpError(400, 'A group message can have up to 8 people');
  const people = [agentId, ...others].sort();
  const key = people.join(',');
  const { rows } = await pool.query(
    `INSERT INTO chat_channels (tenant_id, kind, dm_key, created_by) VALUES ($1,'dm',$2,$3)
     ON CONFLICT (tenant_id, dm_key) WHERE kind = 'dm' DO UPDATE SET archived = false RETURNING id`,
    [tenantId, key, agentId],
  );
  for (const id of people)
    await pool.query(
      `INSERT INTO chat_members (channel_id, agent_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [rows[0].id, id],
    );
  return { id: rows[0].id };
}

async function join(tenantId, agentId, channelId) {
  const c = await channelFor(tenantId, agentId, channelId);
  if (!c || c.kind !== 'channel') throw httpError(404, 'Channel not found');
  await pool.query(
    `INSERT INTO chat_members (channel_id, agent_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
    [c.id, agentId],
  );
}

async function leave(tenantId, agentId, channelId) {
  const c = await channelFor(tenantId, agentId, channelId);
  if (!c) throw httpError(404, 'Channel not found');
  if (c.kind === 'channel' && c.name === 'general' && !c.private)
    throw httpError(400, 'Everyone stays in #general');
  await pool.query(
    `DELETE FROM chat_members WHERE channel_id = $1 AND agent_id = $2`,
    [c.id, agentId],
  );
}

async function updateChannel(tenantId, agent, channelId, b) {
  const c = await channelFor(tenantId, agent.id, channelId);
  if (!c || c.kind !== 'channel') throw httpError(404, 'Channel not found');
  if (c.created_by !== agent.id && agent.role !== 'admin')
    throw httpError(
      403,
      'Only the creator or an admin can change this channel',
    );
  const name =
    b.name !== undefined && c.name !== 'general' ? cleanName(b.name) : c.name;
  const topic = b.topic !== undefined ? text(b.topic, 250) : c.topic;
  const archived =
    b.archived !== undefined && c.name !== 'general'
      ? Boolean(b.archived)
      : c.archived;
  try {
    await pool.query(
      `UPDATE chat_channels SET name = $2, topic = $3, archived = $4 WHERE id = $1`,
      [c.id, name, topic, archived],
    );
  } catch (err) {
    if (err.code === '23505') throw httpError(409, `#${name} already exists`);
    throw err;
  }
  if (Array.isArray(b.add_member_ids)) {
    for (const id of await validAgents(tenantId, b.add_member_ids))
      await pool.query(
        `INSERT INTO chat_members (channel_id, agent_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [c.id, id],
      );
  }
  return { ...c, name, topic, archived };
}

async function channelMembers(tenantId, agentId, channelId) {
  const c = await channelFor(tenantId, agentId, channelId);
  if (!c) throw httpError(404, 'Channel not found');
  const { rows } = await pool.query(
    `SELECT a.id, a.name, a.email, a.role FROM chat_members m JOIN agents a ON a.id = m.agent_id WHERE m.channel_id = $1 ORDER BY a.name`,
    [c.id],
  );
  return rows;
}

// ── Messages ─────────────────────────────────────────────────────────────────
const MSG_SELECT = `SELECT x.id, x.channel_id, x.agent_id, x.parent_id, x.reply_count, x.mentions, x.mention_all,
    x.edited_at, x.created_at, x.deleted_at,
    CASE WHEN x.deleted_at IS NULL THEN x.body ELSE '' END AS body,
    CASE WHEN x.deleted_at IS NULL THEN x.attachments ELSE '[]'::jsonb END AS attachments,
    a.name AS author,
    COALESCE((SELECT json_agg(json_build_object('emoji', r.emoji, 'count', r.n, 'mine', r.mine)) FROM (
       SELECT emoji, count(*)::int AS n, bool_or(agent_id = $2) AS mine FROM chat_reactions WHERE message_id = x.id GROUP BY emoji ORDER BY min(emoji)) r), '[]') AS reactions
  FROM chat_messages x LEFT JOIN agents a ON a.id = x.agent_id`;

async function messages(
  tenantId,
  agentId,
  channelId,
  { before, limit = 50 } = {},
) {
  const c = await channelFor(tenantId, agentId, channelId);
  if (!c) throw httpError(404, 'Channel not found');
  const params = [c.id, agentId];
  let f = '';
  if (before) {
    params.push(new Date(before));
    f = `AND x.created_at < $3`;
  }
  params.push(Math.min(100, Number(limit) || 50));
  const { rows } = await pool.query(
    `${MSG_SELECT} WHERE x.channel_id = $1 AND x.parent_id IS NULL ${f} ORDER BY x.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows.reverse();
}

async function thread(tenantId, agentId, messageId) {
  if (!isId(messageId)) throw httpError(404, 'Message not found');
  const { rows: root } = await pool.query(`${MSG_SELECT} WHERE x.id = $1`, [
    messageId,
    agentId,
  ]);
  if (!root[0] || !(await channelFor(tenantId, agentId, root[0].channel_id)))
    throw httpError(404, 'Message not found');
  const { rows } = await pool.query(
    `${MSG_SELECT} WHERE x.parent_id = $1 ORDER BY x.created_at`,
    [messageId, agentId],
  );
  return { root: root[0], replies: rows };
}

function cleanAttachments(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 10)
    .map((a) => ({
      name: text(a.name, 200),
      url: text(a.url, 1000),
      type: text(a.type, 100),
      size: Math.max(0, Number(a.size) || 0),
    }))
    .filter(
      (a) =>
        a.name && (/^https:\/\//i.test(a.url) || a.url.startsWith('/uploads/')),
    );
}

async function send(tenantId, agent, channelId, b) {
  const c = await channelFor(tenantId, agent.id, channelId);
  if (!c || c.archived) throw httpError(404, 'Channel not found');
  const body = text(b.body, 8000);
  const attachments = cleanAttachments(b.attachments);
  if (!body && !attachments.length) throw httpError(400, 'Write a message');
  let parentId = null;
  if (isId(b.parent_id)) {
    const { rows } = await pool.query(
      `SELECT id, parent_id FROM chat_messages WHERE channel_id = $1 AND id = $2`,
      [c.id, b.parent_id],
    );
    if (!rows[0]) throw httpError(404, 'Message not found');
    parentId = rows[0].parent_id || rows[0].id;
  }
  // Joining a public channel happens by writing in it.
  if (!c.is_member)
    await pool.query(
      `INSERT INTO chat_members (channel_id, agent_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [c.id, agent.id],
    );
  const members = await memberIds(c.id);
  const mentions = (await validAgents(tenantId, b.mentions)).filter(
    (id) => c.kind === 'dm' || !c.private || members.includes(id),
  );
  const mentionAll = Boolean(b.mention_all) && c.kind === 'channel';
  // People mentioned in a public channel join it, so they see the mention.
  if (c.kind === 'channel' && !c.private)
    for (const id of mentions)
      await pool.query(
        `INSERT INTO chat_members (channel_id, agent_id, last_read_at) VALUES ($1,$2,NOW() - interval '1 second') ON CONFLICT DO NOTHING`,
        [c.id, id],
      );
  const { rows } = await pool.query(
    `INSERT INTO chat_messages (channel_id, agent_id, parent_id, body, mentions, mention_all, attachments)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [
      c.id,
      agent.id,
      parentId,
      body,
      mentions,
      mentionAll,
      JSON.stringify(attachments),
    ],
  );
  if (parentId)
    await pool.query(
      `UPDATE chat_messages SET reply_count = reply_count + 1 WHERE id = $1`,
      [parentId],
    );
  else
    await pool.query(
      `UPDATE chat_channels SET last_message_at = NOW() WHERE id = $1`,
      [c.id],
    );
  await pool.query(
    `UPDATE chat_members SET last_read_at = NOW() WHERE channel_id = $1 AND agent_id = $2`,
    [c.id, agent.id],
  );
  const { rows: msg } = await pool.query(`${MSG_SELECT} WHERE x.id = $1`, [
    rows[0].id,
    agent.id,
  ]);
  return { channel: c, message: msg[0] };
}

async function edit(tenantId, agent, messageId, body) {
  if (!isId(messageId)) throw httpError(404, 'Message not found');
  const { rows } = await pool.query(
    `SELECT * FROM chat_messages WHERE id = $1 AND deleted_at IS NULL`,
    [messageId],
  );
  const m = rows[0];
  const c = m && (await channelFor(tenantId, agent.id, m.channel_id));
  if (!c) throw httpError(404, 'Message not found');
  if (m.agent_id !== agent.id)
    throw httpError(403, 'You can only edit your own messages');
  const b = text(body, 8000);
  if (!b) throw httpError(400, 'Write a message');
  await pool.query(
    `UPDATE chat_messages SET body = $2, edited_at = NOW() WHERE id = $1`,
    [m.id, b],
  );
  const { rows: out } = await pool.query(`${MSG_SELECT} WHERE x.id = $1`, [
    m.id,
    agent.id,
  ]);
  return { channel: c, message: out[0] };
}

async function remove(tenantId, agent, messageId) {
  if (!isId(messageId)) throw httpError(404, 'Message not found');
  const { rows } = await pool.query(
    `SELECT * FROM chat_messages WHERE id = $1 AND deleted_at IS NULL`,
    [messageId],
  );
  const m = rows[0];
  const c = m && (await channelFor(tenantId, agent.id, m.channel_id));
  if (!c) throw httpError(404, 'Message not found');
  if (m.agent_id !== agent.id && agent.role !== 'admin')
    throw httpError(403, 'You can only delete your own messages');
  await pool.query(
    `UPDATE chat_messages SET deleted_at = NOW() WHERE id = $1`,
    [m.id],
  );
  return {
    channel: c,
    message: { id: m.id, channel_id: m.channel_id, parent_id: m.parent_id },
  };
}

const EMOJI =
  /^(\p{Extended_Pictographic}|\p{Emoji_Presentation})(\uFE0F|\u200D(\p{Extended_Pictographic}|\p{Emoji_Presentation})|[\u{1F3FB}-\u{1F3FF}])*$/u;
async function react(tenantId, agent, messageId, emoji) {
  if (!isId(messageId) || !EMOJI.test(String(emoji || '')))
    throw httpError(400, 'Pick an emoji');
  const { rows } = await pool.query(
    `SELECT channel_id FROM chat_messages WHERE id = $1 AND deleted_at IS NULL`,
    [messageId],
  );
  const c =
    rows[0] && (await channelFor(tenantId, agent.id, rows[0].channel_id));
  if (!c) throw httpError(404, 'Message not found');
  const del = await pool.query(
    `DELETE FROM chat_reactions WHERE message_id = $1 AND agent_id = $2 AND emoji = $3`,
    [messageId, agent.id, emoji],
  );
  if (!del.rowCount)
    await pool.query(
      `INSERT INTO chat_reactions (message_id, agent_id, emoji) VALUES ($1,$2,$3)`,
      [messageId, agent.id, emoji],
    );
  const { rows: out } = await pool.query(`${MSG_SELECT} WHERE x.id = $1`, [
    messageId,
    agent.id,
  ]);
  return { channel: c, message: out[0] };
}

async function markRead(tenantId, agentId, channelId) {
  const c = await channelFor(tenantId, agentId, channelId);
  if (!c) throw httpError(404, 'Channel not found');
  await pool.query(
    `UPDATE chat_members SET last_read_at = NOW() WHERE channel_id = $1 AND agent_id = $2`,
    [c.id, agentId],
  );
}

async function setMuted(tenantId, agentId, channelId, muted) {
  const c = await channelFor(tenantId, agentId, channelId);
  if (!c) throw httpError(404, 'Channel not found');
  await pool.query(
    `UPDATE chat_members SET muted = $3 WHERE channel_id = $1 AND agent_id = $2`,
    [c.id, agentId, Boolean(muted)],
  );
}

/** Searches messages in channels the person can see. */
async function search(tenantId, agentId, q) {
  const term = text(q, 100);
  if (term.length < 2) return [];
  const { rows } = await pool.query(
    `SELECT x.id, x.channel_id, x.parent_id, x.body, x.created_at, a.name AS author, c.name AS channel_name, c.kind
       FROM chat_messages x JOIN chat_channels c ON c.id = x.channel_id LEFT JOIN agents a ON a.id = x.agent_id
      WHERE c.tenant_id = $1 AND x.deleted_at IS NULL AND x.body ILIKE $3
        AND (EXISTS (SELECT 1 FROM chat_members m WHERE m.channel_id = c.id AND m.agent_id = $2) OR (c.kind = 'channel' AND NOT c.private))
      ORDER BY x.created_at DESC LIMIT 50`,
    [tenantId, agentId, `%${term.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`],
  );
  return rows;
}

async function unreadTotal(tenantId, agentId) {
  const list = await myChannels(tenantId, agentId);
  return list.filter((c) => !c.muted).reduce((a, c) => a + c.unread, 0);
}

module.exports = {
  ensureSchema,
  httpError,
  isId,
  channelFor,
  audience,
  myChannels,
  browse,
  cleanName,
  createChannel,
  openDm,
  join,
  leave,
  updateChannel,
  channelMembers,
  messages,
  thread,
  cleanAttachments,
  send,
  edit,
  remove,
  react,
  markRead,
  setMuted,
  search,
  unreadTotal,
};
