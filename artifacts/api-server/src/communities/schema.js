'use strict';

/**
 * communities/schema.js — member communities with a feed and a classroom.
 *
 *   communities           a community: join policy (open / approval / paid), price, levels
 *   community_spaces      feed categories (General, Wins, Questions…)
 *   community_members     people who joined (outside members, not staff): role, status, points
 *   community_logins      one-time sign-in links (hashed), 30 minutes
 *   community_sessions    member sessions (hashed tokens), 30 days
 *   community_posts       posts (by a member or by staff), pinned, in a space
 *   community_comments    comments and replies
 *   community_likes       likes on posts and comments (one per member)
 *   community_courses · community_modules · community_lessons    the classroom
 *   community_progress    lessons a member has completed
 */

const { pool } = require('../lib/db');

let ready = null;

function ensureSchema() {
  if (!ready) {
    ready = require('../payments/schema')
      .ensureSchema()
      .then(() =>
        pool.query(`
         CREATE TABLE IF NOT EXISTS communities (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id    UUID NOT NULL,
           name         TEXT NOT NULL,
           slug         TEXT NOT NULL UNIQUE,
           description  TEXT NOT NULL DEFAULT '',
           color        TEXT NOT NULL DEFAULT '#b8892f',
           join_policy  TEXT NOT NULL DEFAULT 'open' CHECK (join_policy IN ('open','approval','paid')),
           price        BIGINT NOT NULL DEFAULT 0,
           currency     TEXT NOT NULL DEFAULT 'pkr',
           level_names  JSONB NOT NULL DEFAULT '[]',
           active       BOOLEAN NOT NULL DEFAULT true,
           created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_communities_tenant ON communities (tenant_id);

         CREATE TABLE IF NOT EXISTS community_spaces (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           community_id UUID NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
           name         TEXT NOT NULL,
           position     INTEGER NOT NULL DEFAULT 0,
           admin_only   BOOLEAN NOT NULL DEFAULT false
         );

         CREATE TABLE IF NOT EXISTS community_members (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           community_id UUID NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
           tenant_id    UUID NOT NULL,
           email        TEXT NOT NULL,
           name         TEXT NOT NULL DEFAULT '',
           bio          TEXT NOT NULL DEFAULT '',
           role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','moderator','admin')),
           status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','awaiting_payment','banned')),
           points       INTEGER NOT NULL DEFAULT 0,
           invoice_id   UUID,
           visitor_id   UUID,
           joined_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           last_seen_at TIMESTAMPTZ,
           UNIQUE (community_id, email)
         );

         CREATE TABLE IF NOT EXISTS community_logins (
           token_hash TEXT PRIMARY KEY,
           member_id  UUID NOT NULL REFERENCES community_members(id) ON DELETE CASCADE,
           expires_at TIMESTAMPTZ NOT NULL,
           used_at    TIMESTAMPTZ
         );
         CREATE TABLE IF NOT EXISTS community_sessions (
           token_hash TEXT PRIMARY KEY,
           member_id  UUID NOT NULL REFERENCES community_members(id) ON DELETE CASCADE,
           expires_at TIMESTAMPTZ NOT NULL
         );

         CREATE TABLE IF NOT EXISTS community_posts (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           community_id UUID NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
           space_id     UUID,
           member_id    UUID REFERENCES community_members(id) ON DELETE SET NULL,
           staff_name   TEXT,
           title        TEXT NOT NULL DEFAULT '',
           body         TEXT NOT NULL,
           link_url     TEXT NOT NULL DEFAULT '',
           pinned       BOOLEAN NOT NULL DEFAULT false,
           likes        INTEGER NOT NULL DEFAULT 0,
           comments     INTEGER NOT NULL DEFAULT 0,
           created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_community_posts ON community_posts (community_id, pinned DESC, last_activity_at DESC);

         CREATE TABLE IF NOT EXISTS community_comments (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           post_id    UUID NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
           parent_id  UUID,
           member_id  UUID REFERENCES community_members(id) ON DELETE SET NULL,
           staff_name TEXT,
           body       TEXT NOT NULL,
           likes      INTEGER NOT NULL DEFAULT 0,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_community_comments ON community_comments (post_id, created_at);

         CREATE TABLE IF NOT EXISTS community_likes (
           member_id  UUID NOT NULL REFERENCES community_members(id) ON DELETE CASCADE,
           target     TEXT NOT NULL CHECK (target IN ('post','comment')),
           target_id  UUID NOT NULL,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           PRIMARY KEY (member_id, target, target_id)
         );

         CREATE TABLE IF NOT EXISTS community_courses (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           community_id UUID NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
           title        TEXT NOT NULL,
           description  TEXT NOT NULL DEFAULT '',
           min_level    INTEGER NOT NULL DEFAULT 1,
           published    BOOLEAN NOT NULL DEFAULT false,
           position     INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS community_modules (
           id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           course_id UUID NOT NULL REFERENCES community_courses(id) ON DELETE CASCADE,
           title     TEXT NOT NULL,
           position  INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS community_lessons (
           id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           module_id UUID NOT NULL REFERENCES community_modules(id) ON DELETE CASCADE,
           title     TEXT NOT NULL,
           body      TEXT NOT NULL DEFAULT '',
           video_url TEXT NOT NULL DEFAULT '',
           resources JSONB NOT NULL DEFAULT '[]',
           published BOOLEAN NOT NULL DEFAULT true,
           position  INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS community_progress (
           member_id    UUID NOT NULL REFERENCES community_members(id) ON DELETE CASCADE,
           lesson_id    UUID NOT NULL REFERENCES community_lessons(id) ON DELETE CASCADE,
           completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           PRIMARY KEY (member_id, lesson_id)
         );`),
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSchema };
