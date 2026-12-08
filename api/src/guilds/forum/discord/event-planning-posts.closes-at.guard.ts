/**
 * ROK-2434 (Codex plan review finding 1) — a subject sync read "unbound"
 * before a bind and writes its `closes_at` after the bind hook closed the
 * post. An opening / extending value (null or in the future) is therefore
 * written only while the subject's hub still lets it post in event-planning
 * (`hubAllowsPlanningPostSql`), in the same UPDATE. A closing value is
 * always allowed. Read committed: a guarded UPDATE that starts after the
 * binding commit writes nothing; one that locks the row first makes the
 * hook's UPDATE re-check after it and close the row. The third case — its
 * snapshot predates the binding but the hook's whole UPDATE commits before
 * it reaches the row — writes anyway (EvalPlanQual re-checks the row, not
 * the sub-selects' snapshot), so a written opening value is re-checked in a
 * second statement, whose fresh snapshot sees the binding, and closed.
 */
import { and, eq, gt, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import * as schema from '../../../drizzle/schema';
import { hubAllowsPlanningPostSql } from './event-planning-posts.hub';
import { setPlanningPostClosesAt } from './event-planning-posts.queries';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

const posts = schema.eventPlanningPosts;

/**
 * The registry post's subject has a hub `guild_id` matching `pred`, per
 * subject kind: an event's own `guild_id`; a lineup's; a poll's (a match)
 * through its lineup, the join `findPollForSync` makes.
 */
export function planningSubjectGuildWhere(
  pred: (guildId: AnyPgColumn) => SQL,
): SQL {
  const e = schema.events;
  const l = schema.communityLineups;
  const m = schema.communityLineupMatches;
  const kind = posts.subjectKind;
  const id = posts.subjectId;
  const event = sql`(${kind} = 'event' and exists (select 1 from ${e} where ${e.id} = ${id} and ${pred(e.guildId)}))`;
  const lineup = sql`(${kind} = 'lineup' and exists (select 1 from ${l} where ${l.id} = ${id} and ${pred(l.guildId)}))`;
  const poll = sql`(${kind} = 'poll' and exists (select 1 from ${m} inner join ${l} on ${l.id} = ${m.lineupId} where ${m.id} = ${id} and ${pred(l.guildId)}))`;
  return sql`(${event} or ${lineup} or ${poll})`;
}

/** A value that closes the post now (or already did). */
export function isClosingValue(closesAt: Date | null, now: Date): boolean {
  return closesAt !== null && closesAt <= now;
}

/**
 * Write `closesAt`; an opening / extending value only while the subject is
 * still on the event-planning path. Returns whether a row was written.
 */
export async function setPlanningPostClosesAtIfOnPath(
  db: ForumDiscordDb,
  postId: number,
  closesAt: Date | null,
  now: Date,
): Promise<boolean> {
  if (isClosingValue(closesAt, now)) {
    await setPlanningPostClosesAt(db, postId, closesAt);
    return true;
  }
  const written = await db
    .update(posts)
    .set({ closesAt })
    .where(
      and(
        eq(posts.id, postId),
        isNull(posts.discordDeletedAt),
        planningSubjectGuildWhere(hubAllowsPlanningPostSql),
      ),
    )
    .returning({ id: posts.id });
  if (written.length === 0) return false;
  await closeIfOffPath(db, postId, now);
  return true;
}

/**
 * Write-then-verify (ROK-2434 review MINOR-1): a NEW statement, so a new
 * read-committed snapshot that sees a binding committed while the guarded
 * write ran; closes the still-open post if its subject left the path.
 */
async function closeIfOffPath(
  db: ForumDiscordDb,
  postId: number,
  now: Date,
): Promise<void> {
  await db
    .update(posts)
    .set({ closesAt: now })
    .where(
      and(
        eq(posts.id, postId),
        isNull(posts.discordDeletedAt),
        or(isNull(posts.closesAt), gt(posts.closesAt, now)),
        planningSubjectGuildWhere(
          (g) => sql`not ${hubAllowsPlanningPostSql(g)}`,
        ),
      ),
    );
}
