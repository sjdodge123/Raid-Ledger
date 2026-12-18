/**
 * Authorization helpers for standalone reschedule polls (ROK-1370).
 *
 * Opening a poll linked to an event is destructive — it flips the event's embed
 * to RESCHEDULING, tears down its Discord Scheduled Event, and suppresses its
 * reminder/start/completion/role-gap scans — and completing one re-emits
 * UPDATED (embed → POSTED, SE recreated). The pre-existing endpoints only
 * checked existence, so any authenticated user could target another user's
 * event; these guards restrict the destructive paths to the event/poll owner
 * or an admin.
 *
 * ROK-1844: completing an UNLINKED poll is not harmless either — it closes the
 * poll for everyone and, with an `eventId`, signs every yes-voter onto that
 * event, hearts the game and DMs them. Every completion is now owner/staff
 * only, and the `eventId` must be the caller's and come from this poll.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import { assertCallerMayViewPoll } from '../scheduling/scheduling-guard.helpers';
import { assertSlotIsFuture } from '../scheduling/scheduling-lock-in.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/** 409 copy when an event cannot take a (new) reschedule poll. */
export const RESCHEDULE_CONFLICT_MESSAGE =
  'Event is already being rescheduled or has been cancelled.';

/** An event's owner and reschedule state, or null when it does not exist. */
async function findEventRescheduleState(db: Db, eventId: number) {
  const [row] = await db
    .select({
      creatorId: schema.events.creatorId,
      reschedulingPollId: schema.events.reschedulingPollId,
      cancelledAt: schema.events.cancelledAt,
    })
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  return row ?? null;
}

/** Fetch an event's creatorId, or null when the event does not exist. */
async function findEventCreatorId(
  db: Db,
  eventId: number,
): Promise<number | null> {
  return (await findEventRescheduleState(db, eventId))?.creatorId ?? null;
}

/**
 * P1 — authorize opening a reschedule poll against `eventId`. 404 when the
 * event is gone (preserves the pre-existing not-found contract), 403 unless the
 * caller owns the event or is an admin.
 *
 * ROK-2463: also 409 here — BEFORE the poll's lineup and match are inserted —
 * when the event is already being rescheduled or was cancelled. The atomic
 * stamp used to be the only check and it runs after those inserts, so every
 * refused create left an empty, still-listed poll behind.
 */
export async function assertCanRescheduleEvent(
  db: Db,
  eventId: number,
  userId: number,
  isAdmin: boolean,
): Promise<void> {
  const event = await findEventRescheduleState(db, eventId);
  if (!event) throw new NotFoundException('Event not found');
  if (event.creatorId !== userId && !isAdmin) {
    throw new ForbiddenException('You can only reschedule your own events');
  }
  if (event.reschedulingPollId !== null || event.cancelledAt !== null) {
    throw new ConflictException(RESCHEDULE_CONFLICT_MESSAGE);
  }
}

/** What the completion guard needs to know about a standalone poll. */
interface PollContext {
  matchId: number;
  lineupId: number;
  pollCreatorId: number;
  visibility: 'public' | 'private';
  linkedEventId: number | null;
  pollGameId: number;
}

/** Fetch a poll match's ownership/linkage context, or null. */
async function fetchPollContext(
  db: Db,
  matchId: number,
): Promise<PollContext | null> {
  const [ctx] = await db
    .select({
      matchId: schema.communityLineupMatches.id,
      lineupId: schema.communityLineups.id,
      pollCreatorId: schema.communityLineups.createdBy,
      visibility: schema.communityLineups.visibility,
      linkedEventId: schema.communityLineupMatches.linkedEventId,
      pollGameId: schema.communityLineupMatches.gameId,
    })
    .from(schema.communityLineupMatches)
    .innerJoin(
      schema.communityLineups,
      eq(schema.communityLineups.id, schema.communityLineupMatches.lineupId),
    )
    // ROK-2024: a regular lineup match is completed through the same path, so
    // it gets the same guards — its organiser is the lineup's creator.
    .where(eq(schema.communityLineupMatches.id, matchId))
    .limit(1);
  return ctx ?? null;
}

/** The caller of a completion: their id and whether they are staff. */
export interface Caller {
  id: number;
  isAdmin: boolean;
}

/**
 * AC1 — the poll creator, the linked event's creator or staff may complete.
 * Anyone else gets 403, or the private-poll 404 when they cannot even view it.
 */
async function assertMayCompletePoll(
  db: Db,
  ctx: PollContext,
  caller: Caller,
): Promise<void> {
  if (caller.isAdmin || caller.id === ctx.pollCreatorId) return;
  if (ctx.linkedEventId !== null) {
    const eventCreatorId = await findEventCreatorId(db, ctx.linkedEventId);
    if (caller.id === eventCreatorId) return;
  }
  await assertCallerMayViewPoll(
    db,
    {
      id: ctx.lineupId,
      createdBy: ctx.pollCreatorId,
      visibility: ctx.visibility,
    },
    { id: caller.id },
  );
  throw new ForbiddenException('Only the poll owner can lock in this poll');
}

/**
 * AC3 — the event the yes-voters are signed up to must be the caller's (or
 * staff's) and must come from this poll: its linked event, or — for an
 * unlinked poll — the event created FROM this poll (`created_from_poll_id`,
 * stamped at creation by the create-event form's `schedulingMatchId`). Same
 * game / later creation date is not provenance. 404 when the event is gone.
 */
async function assertMayUseEvent(
  db: Db,
  ctx: PollContext,
  eventId: number,
  caller: Caller,
): Promise<Date> {
  const [event] = await db
    .select({
      creatorId: schema.events.creatorId,
      createdFromPollId: schema.events.createdFromPollId,
      gameId: schema.events.gameId,
      duration: schema.events.duration,
    })
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  if (!event) throw new NotFoundException('Event not found');
  if (!caller.isAdmin && event.creatorId !== caller.id) {
    throw new ForbiddenException(
      'You can only sign voters up to your own event',
    );
  }
  assertEventIsFromPoll(ctx, eventId, event);
  return event.duration[0];
}

/**
 * Provenance (403) plus the event's CURRENT game (400): provenance is stamped
 * at creation, so an event whose game was PATCHed afterwards must not carry
 * this poll's yes-voters into another game.
 */
function assertEventIsFromPoll(
  ctx: PollContext,
  eventId: number,
  event: { createdFromPollId: number | null; gameId: number | null },
): void {
  const fromThisPoll =
    eventId === ctx.linkedEventId ||
    (ctx.linkedEventId === null && event.createdFromPollId === ctx.matchId);
  if (!fromThisPoll) {
    throw new ForbiddenException('That event was not created from this poll');
  }
  if (event.gameId !== ctx.pollGameId) {
    throw new BadRequestException(
      "The event's game no longer matches the poll",
    );
  }
}

/**
 * ROK-1844 — the winning slot must be the event's own start, so slot A's
 * yes-voters are never signed into an event at slot B (400).
 */
function assertSlotIsEventStart(eventStart: Date, startTime: string): void {
  if (eventStart.getTime() !== new Date(startTime).getTime()) {
    throw new BadRequestException("startTime must equal the event's start");
  }
}

/** ROK-1844 — `startTime` must be one of the poll's proposed slots (400). */
async function assertIsPollSlot(
  db: Db,
  matchId: number,
  startTime: string,
): Promise<void> {
  const at = new Date(startTime).getTime();
  const slots = await db
    .select({ proposedTime: schema.communityLineupScheduleSlots.proposedTime })
    .from(schema.communityLineupScheduleSlots)
    .where(eq(schema.communityLineupScheduleSlots.matchId, matchId));
  if (!slots.some((s) => s.proposedTime.getTime() === at)) {
    throw new BadRequestException("startTime is not one of this poll's slots");
  }
}

/** What a completion signs voters up to: the event and the winning slot. */
export interface CompletionTarget {
  eventId?: number | undefined;
  /** ROK-2040: the event is about to MOVE to `startTime`, so skip start-equality. */
  eventMovesToSlot?: boolean | undefined;
  startTime?: string | undefined;
}

/**
 * P2 / ROK-1844 — authorize completing (locking in) a standalone poll, the
 * `eventId` its yes-voters will be signed up to and the slot (`startTime`)
 * that picks them. An unknown match is a no-op so the caller's usual 404
 * still applies.
 */
export async function assertCanCompletePoll(
  db: Db,
  matchId: number,
  caller: Caller,
  target: CompletionTarget = {},
): Promise<void> {
  const ctx = await fetchPollContext(db, matchId);
  if (!ctx) return;
  await assertMayCompletePoll(db, ctx, caller);
  const eventStart =
    target.eventId === undefined
      ? null
      : await assertMayUseEvent(db, ctx, target.eventId, caller);
  if (target.startTime !== undefined) {
    await assertIsPollSlot(db, matchId, target.startTime);
    if (eventStart && !target.eventMovesToSlot) {
      assertSlotIsEventStart(eventStart, target.startTime);
    }
  }
}

/** What a claim-first lock-in (ROK-2032) is checked against. */
export interface LockInPollTarget {
  /** The start time of the event the lock-in is about to create. */
  eventStart: string;
  /** The winning slot; absent for a close-only lock-in (D4). */
  startTime?: string | undefined;
}

/**
 * ROK-2032 — the poll-level twin of `assertCanCompletePoll` for a lock-in
 * that has no event yet: owner/staff only (403/404), never a reschedule poll
 * (400: that one moves its event in place), and the slot must be one of the
 * poll's, equal the new event's start and lie in the future (400).
 */
export async function assertCanLockInPoll(
  db: Db,
  matchId: number,
  caller: Caller,
  target: LockInPollTarget,
): Promise<void> {
  const ctx = await fetchPollContext(db, matchId);
  if (!ctx) throw new NotFoundException('Poll not found');
  await assertMayCompletePoll(db, ctx, caller);
  if (ctx.linkedEventId !== null) {
    throw new BadRequestException(
      'A reschedule poll is locked in by moving its event',
    );
  }
  if (target.startTime === undefined) return;
  await assertIsPollSlot(db, matchId, target.startTime);
  assertSlotIsEventStart(new Date(target.eventStart), target.startTime);
  assertSlotIsFuture(target.startTime);
}
