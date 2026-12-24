/**
 * The active standalone-poll list — the events-page banner (ROK-1609/1750)
 * and, filtered by hub, the hub Events tab's "Open polls" (ROK-1893 P3).
 */
import { sql, type SQL } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { ActiveStandalonePollDto } from '@raid-ledger/contract';
import type * as schema from '../../drizzle/schema';
import { votableStandalonePollSql } from './standalone-poll-votable.helpers';

type Db = PostgresJsDatabase<typeof schema>;

// A type alias (not an interface) so it satisfies `Record<string, unknown>`.
type ActivePollRow = {
  matchId: number;
  visibility: 'public' | 'private';
  lineupId: number;
  gameName: string;
  gameCoverUrl: string | null;
  memberCount: number;
  slotCount: number;
  hubId: number | null;
  hubName: string | null;
  linkedEventId: number | null;
  linkedEventTitle: string | null;
};

/**
 * An active-list item; `hub` only when the tagged hub is visible,
 * `linkedEvent` only when the poll reschedules a live event (ROK-2465).
 */
export type ActiveStandalonePoll = ActiveStandalonePollDto & {
  visibility: 'public' | 'private';
  hub: { id: number; name: string } | null;
  linkedEvent: { id: number; title: string } | null;
};

/** ROK-2465: the caller made the poll or is one of its match members. */
function callerIsInPollSql(callerId: number): SQL {
  return sql`(
    l.created_by = ${callerId}
    OR EXISTS (
      SELECT 1 FROM community_lineup_match_members cm
      WHERE cm.match_id = m.id AND cm.user_id = ${callerId}
    )
  )`;
}

/**
 * Hub-list filter: polls tagged to `hubId`, and only while that hub is
 * visible. Without a `hubId` (the site-wide banner) a hub-tagged poll is left
 * out — operator ruling 2026-10-23: a hub poll shows only on its hub — except,
 * per the 2026-12-23 ruling (ROK-2465), for its creator and match members
 * while the hub is visible. Being staff alone adds nothing here.
 */
function hubFilterSql(hubId: number | undefined, callerId: number): SQL {
  return hubId === undefined
    ? sql`AND (l.guild_id IS NULL
        OR (hg.id IS NOT NULL AND ${callerIsInPollSql(callerId)}))`
    : sql`AND l.guild_id = ${hubId} AND hg.id IS NOT NULL`;
}

/** ROK-1750: public, staff, the creator, or an invitee. */
function callerCanSeeSql(caller: { id: number; isAdmin: boolean }): SQL {
  return sql`(
    l.visibility = 'public'
    OR ${caller.isAdmin}::boolean
    OR l.created_by = ${caller.id}
    OR EXISTS (
      SELECT 1 FROM community_lineup_invitees i
      WHERE i.lineup_id = l.id AND i.user_id = ${caller.id}
    )
  )`;
}

/** ROK-2465: `ev` = the one live event poll `m` reschedules, if any. */
function linkedEventJoinSql(): SQL {
  return sql`LEFT JOIN LATERAL (
      SELECT e.id, e.title FROM events e
      WHERE e.rescheduling_poll_id = m.id AND e.cancelled_at IS NULL
      ORDER BY e.id LIMIT 1
    ) ev ON TRUE`;
}

function toActivePoll(row: ActivePollRow): ActiveStandalonePoll {
  const { hubId, hubName, linkedEventId, linkedEventTitle, ...rest } = row;
  const hub =
    hubId !== null && hubName !== null ? { id: hubId, name: hubName } : null;
  const linkedEvent =
    linkedEventId !== null && linkedEventTitle !== null
      ? { id: linkedEventId, title: linkedEventTitle }
      : null;
  return { ...rest, hub, linkedEvent };
}

/**
 * Find all ACTIVE standalone polls the caller may see.
 *
 * ROK-1609: listed only while genuinely votable — see
 * `votableStandalonePollSql` (shared with the weekly digest, ROK-1771) — and
 * visible to the caller (public, admin, creator or invitee; ROK-1750).
 * ROK-1893 P3: `hub` comes from one LEFT JOIN on a VISIBLE community hub; a
 * `hubId` narrows the list to polls tagged to that hub, and its absence
 * drops hub-tagged polls the caller is not part of (see `hubFilterSql`).
 * ROK-2465: `linkedEvent` is the live event the poll reschedules; the LATERAL
 * takes one, so a poll never yields two rows.
 */
export async function findActiveStandalonePolls(
  db: Db,
  caller: { id: number; isAdmin: boolean },
  opts: { hubId?: number } = {},
): Promise<ActiveStandalonePoll[]> {
  const rows = await db.execute<ActivePollRow>(sql`
    SELECT m.id AS "matchId", m.lineup_id AS "lineupId",
           l.visibility AS "visibility",
           g.name AS "gameName", g.cover_url AS "gameCoverUrl",
           COALESCE(mem.cnt, 0)::int AS "memberCount",
           COALESCE(sl.cnt, 0)::int AS "slotCount",
           hg.id AS "hubId", hg.name AS "hubName",
           ev.id AS "linkedEventId", ev.title AS "linkedEventTitle"
    FROM community_lineup_matches m
    JOIN community_lineups l ON l.id = m.lineup_id
    JOIN games g ON g.id = m.game_id
    LEFT JOIN guilds hg ON hg.id = l.guild_id
      AND hg.kind IN ('game_community', 'wow_guild') AND hg.status = 'active'
      AND hg.hidden_at IS NULL
    LEFT JOIN (SELECT match_id, COUNT(*)::int AS cnt FROM community_lineup_match_members GROUP BY match_id) mem ON mem.match_id = m.id
    LEFT JOIN (SELECT match_id, COUNT(*)::int AS cnt FROM community_lineup_schedule_slots GROUP BY match_id) sl ON sl.match_id = m.id
    ${linkedEventJoinSql()}
    WHERE ${votableStandalonePollSql()}
      ${hubFilterSql(opts.hubId, caller.id)}
      AND ${callerCanSeeSql(caller)}
    ORDER BY m.created_at DESC
  `);
  return [...rows].map(toActivePoll);
}
