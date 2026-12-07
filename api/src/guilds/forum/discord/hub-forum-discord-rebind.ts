/**
 * ROK-2419 F4 — rebind after the event-planning fallback. A subject thread
 * (event / poll / lineup) whose hub post was sent under an EARLIER binding
 * goes: hub post → unbind → event-planning fallback → rebind. Its old link
 * makes every job `stale` (review MAJOR-2), so the subject would never post
 * in the current binding again. A post-making op releases that old, sent
 * link — the old Discord post is left exactly as it is (frozen, D9) — so the
 * subject gets a FRESH post in the current forum. Edits / deletes / retries
 * of the old post stay `stale` (never driven).
 */
import { and, eq, lt } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import type { ForumOp, HubForumChange } from '../hub-forum.emit';
import { syncBornAt } from './hub-forum-discord-event-outbound.queries';
import { findThreadLink, isUnsent } from './hub-forum-discord-links.queries';
import { subjectOf } from './hub-forum-discord-subject';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

/** The ops that create a subject's lazy hub post (`ensurePost`). */
const POST_MAKING: ReadonlySet<ForumOp> = new Set<ForumOp>([
  'thread.created',
  'reply.created',
]);

/**
 * `syncBornAt` for a job under the current binding: `now` once a stale
 * subject link was released for a post-making op, else unchanged.
 */
export async function jobBornAt(
  db: ForumDiscordDb,
  change: Pick<HubForumChange, 'threadId' | 'op'>,
  bound: { binding: { boundAt: Date } },
  now: Date,
): Promise<Date | null> {
  const born = await syncBornAt(db, change.threadId, now);
  const { boundAt } = bound.binding;
  if (!born || born >= boundAt || !POST_MAKING.has(change.op)) return born;
  const released = await releaseStaleSubjectLink(db, change.threadId, boundAt);
  return released ? now : born;
}

/**
 * Drop a SUBJECT thread's sent post link made before `boundAt`; true when
 * one was dropped. A plain hub thread (R8: never mirrored after a bind) and
 * an unsent claim (S6 re-sends it) are never touched.
 */
export async function releaseStaleSubjectLink(
  db: ForumDiscordDb,
  threadId: number,
  boundAt: Date,
): Promise<boolean> {
  const t = schema.hubForumThreads;
  const [thread] = await db
    .select({ eventId: t.eventId, matchId: t.matchId, lineupId: t.lineupId })
    .from(t)
    .where(eq(t.id, threadId))
    .limit(1);
  if (!thread || subjectOf(thread) === null) return false;
  const link = await findThreadLink(db, threadId);
  if (!link || isUnsent(link) || link.createdAt >= boundAt) return false;
  const l = schema.hubForumDiscordLinks;
  await db.delete(l).where(and(eq(l.id, link.id), lt(l.createdAt, boundAt)));
  return true;
}
