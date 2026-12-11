/**
 * The community-lineup step of user deletion / data wipe: delete every lineup
 * the user created (children cascade), clearing the one RESTRICT back-reference
 * into them first. Runs in the caller's transaction.
 *
 * `hub_forum_threads.lineup_id` / `.match_id` carry no FK, so the delete alone
 * leaves the lineup's and its scheduling polls' hub threads attached (and open)
 * forever. They are closed + detached first with the same writes the discussion
 * reconcilers use when a lineup or poll is gone. Their non-hub Discord
 * planning posts (`event_planning_posts.subject_id`, no FK either) are retired
 * in the same transaction (ROK-2454): `closes_at` = now, as for a deleted
 * event, so the lock sweep closes them. Cleanup of withdrawn data runs
 * regardless of plugin activation.
 */
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { detachLineupThreads } from '../guilds/forum/subject-discussion/lineup-discussion.queries';
import { detachPollThreads } from '../guilds/forum/subject-discussion/poll-discussion.queries';

type Db = PostgresJsDatabase<typeof schema>;

/** Make the live planning posts of these lineups and polls due now. */
async function retirePlanningPosts(
  tx: Db,
  lineupIds: number[],
  matchIds: number[],
  now: Date,
): Promise<void> {
  const p = schema.eventPlanningPosts;
  const lineupPosts = and(
    eq(p.subjectKind, 'lineup'),
    inArray(p.subjectId, lineupIds),
  );
  const subjects =
    matchIds.length === 0
      ? lineupPosts
      : or(
          lineupPosts,
          and(eq(p.subjectKind, 'poll'), inArray(p.subjectId, matchIds)),
        );
  await tx
    .update(p)
    .set({ closesAt: now })
    .where(
      and(
        subjects,
        isNull(p.discordDeletedAt),
        or(isNull(p.closesAt), gt(p.closesAt, now)),
      ),
    );
}

/** Close + detach the hub threads and planning posts of the user's lineups and polls. */
async function detachUserLineupThreads(tx: Db, userId: number): Promise<void> {
  const l = schema.communityLineups;
  const m = schema.communityLineupMatches;
  const lineups = await tx
    .select({ id: l.id })
    .from(l)
    .where(eq(l.createdBy, userId));
  if (lineups.length === 0) return;
  const lineupIds = lineups.map((r) => r.id);
  const matches = await tx
    .select({ id: m.id })
    .from(m)
    .where(inArray(m.lineupId, lineupIds));
  const now = new Date();
  for (const id of lineupIds) await detachLineupThreads(tx, id, now);
  for (const { id } of matches) await detachPollThreads(tx, id, now);
  const matchIds = matches.map((r) => r.id);
  await retirePlanningPosts(tx, lineupIds, matchIds, now);
}

/** Delete the lineups `userId` created. */
export async function deleteUserLineups(tx: Db, userId: number): Promise<void> {
  await detachUserLineupThreads(tx, userId);
  // `community_lineup_entries.carried_over_from` is the ONLY non-cascade (RESTRICT)
  // back-reference to community_lineups.id: carryOverFromLastDecided() inserts
  // entries in a NEWER lineup pointing at an older one. If the user created that
  // older lineup, a surviving newer lineup's entry would RESTRICT-block the delete
  // below. Null those back-refs first (nullable; only feeds a display boolean).
  const userLineupIds = tx
    .select({ id: schema.communityLineups.id })
    .from(schema.communityLineups)
    .where(eq(schema.communityLineups.createdBy, userId));
  await tx
    .update(schema.communityLineupEntries)
    .set({ carriedOverFrom: null })
    .where(
      inArray(schema.communityLineupEntries.carriedOverFrom, userLineupIds),
    );
  // Deleting the lineup cascades all of its children (child→lineup FKs cascade).
  await tx
    .delete(schema.communityLineups)
    .where(eq(schema.communityLineups.createdBy, userId));
}
