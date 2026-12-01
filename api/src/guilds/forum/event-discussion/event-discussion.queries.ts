/**
 * ROK-2226 — event discussion reads: the event row the reconciler needs, the
 * event's live thread, and whether a user is signed up to the event.
 */
import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import { INACTIVE_SIGNUP_STATUSES } from '../../../events/signup-status.constants';
import type { HubForumReplyRecord } from '../hub-forum.mappers';
import { selectReplies, type Db } from '../hub-forum.queries';

/** A db handle or a transaction from `db.transaction`. */
export type DbOrTx = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * What the reconciler reads from `events`. `end` = scheduled end
 * (`upper(duration)`); `cancelledAt` moves the close (ROK-2272 R2).
 */
export interface EventSyncRow {
  id: number;
  title: string;
  creatorId: number;
  guildId: number | null;
  isAdHoc: boolean;
  end: Date;
  cancelledAt: Date | null;
}

/** The event's live thread (`event_detached_at IS NULL`) — at most one (unique index). */
export interface LiveEventThread {
  id: number;
  guildId: number;
  title: string;
  body: string;
  writeClosesAt: Date | null;
}

/**
 * Signup statuses that may write in an event thread (ruling 2: tentative
 * writes; benched rows keep `signed_up`). Declined/roached-out/departed don't.
 */
export const WRITABLE_SIGNUP_STATUSES = ['signed_up', 'tentative'] as const;

/** The event row, or null when it was deleted. Accepts a transaction. */
export async function findEventForSync(
  db: DbOrTx,
  eventId: number,
): Promise<EventSyncRow | null> {
  const [row] = await db
    .select({
      id: schema.events.id,
      title: schema.events.title,
      creatorId: schema.events.creatorId,
      guildId: schema.events.guildId,
      isAdHoc: schema.events.isAdHoc,
      duration: schema.events.duration,
      cancelledAt: schema.events.cancelledAt,
    })
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  if (!row) return null;
  const { duration, ...rest } = row;
  return { ...rest, end: duration[1] };
}

/** The event's live (attached) thread, or null. */
export async function findLiveEventThread(
  db: DbOrTx,
  eventId: number,
): Promise<LiveEventThread | null> {
  const t = schema.hubForumThreads;
  const [row] = await db
    .select({
      id: t.id,
      guildId: t.guildId,
      title: t.title,
      body: t.body,
      writeClosesAt: t.writeClosesAt,
    })
    .from(t)
    .where(and(eq(t.eventId, eventId), isNull(t.eventDetachedAt)))
    .limit(1);
  return row ?? null;
}

/** True when `userId` holds a writable signup on the event (§6, ruling 2). */
export async function isEventSignup(
  db: Db,
  eventId: number,
  userId: number,
): Promise<boolean> {
  const s = schema.eventSignups;
  const [row] = await db
    .select({ id: s.id })
    .from(s)
    .where(
      and(
        eq(s.eventId, eventId),
        eq(s.userId, userId),
        inArray(s.status, [...WRITABLE_SIGNUP_STATUSES]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** ROK-2229: the event's active signups, bench included ("18 / 40 signed up"). */
export async function countEventSignups(
  db: Db,
  eventId: number,
): Promise<number> {
  const s = schema.eventSignups;
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s)
    .where(
      and(
        eq(s.eventId, eventId),
        notInArray(s.status, [...INACTIVE_SIGNUP_STATUSES]),
      ),
    );
  return Number(rows[0]?.n ?? 0);
}

/**
 * The `limit` newest live replies of a thread, oldest first (the event card).
 * ROK-2274: signup lines are not replies — they never reach the card.
 */
export async function newestLiveReplies(
  db: Db,
  threadId: number,
  limit: number,
): Promise<HubForumReplyRecord[]> {
  const r = schema.hubForumReplies;
  const rows = await selectReplies(
    db,
    and(eq(r.threadId, threadId), isNull(r.deletedAt), eq(r.kind, 'reply')),
  )
    .orderBy(desc(r.createdAt), desc(r.id))
    .limit(limit);
  return rows
    .map((row) => ({ reply: row.reply, author: row.author }))
    .reverse();
}

/** The thread a reply lives in — live OR detached — for reply deletion. */
export interface ReplyHome {
  guildId: number;
  threadId: number;
  eventId: number | null;
}

/**
 * Where reply `replyId` lives, or null. Codex P2: deletion resolves through
 * the reply's OWN thread, so an untag/retag (which detaches it) never strands
 * an author's reply behind the event's newer live thread.
 */
export async function findReplyHome(
  db: Db,
  replyId: number,
): Promise<ReplyHome | null> {
  const r = schema.hubForumReplies;
  const t = schema.hubForumThreads;
  const [row] = await db
    .select({ guildId: t.guildId, threadId: t.id, eventId: t.eventId })
    .from(r)
    .innerJoin(t, eq(t.id, r.threadId))
    .where(eq(r.id, replyId))
    .limit(1);
  return row ?? null;
}
