/**
 * Conversion-target validation for `POST /lfg/:gameId/convert`
 * (ROK-1451 rework — M1 / Codex P2-c; tightened by ROK-2326).
 *
 * `converted_to_poll_id` / `converted_to_event_id` are provenance: they claim
 * "this group became THAT poll/event". Writing them straight from the request
 * body let a nonexistent id surface as an FK 500 and let a real-but-unrelated
 * id record a false claim for every member of the group.
 *
 * ROK-2326 (operator ruling 2026-12-02): the target must also be live (an
 * event not cancelled and not yet ended — `extended_until` counts, an ended
 * ad-hoc session does not, as in `isEventOver`; a poll `pollStatusFromMatch`
 * calls open) and the caller's own (creator) or joined (event: a member
 * signup; poll: a match member). Every miss is the SAME 404, so the endpoint no longer says whether an id exists,
 * belongs to another game, or belongs to someone else.
 */
import { NotFoundException } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import type { LfgDb } from './lfg-query.helpers';
import type { LfgConversionTarget } from './lfg-write.helpers';
import { EVENT_MEMBER_SIGNUP_STATUSES } from './lfg-convert-role.helpers';
import { pollStatusFromMatch } from '../lineups/scheduling/scheduling-poll-embed.helpers';

/** The one refusal body for every unusable target (ROK-2326). */
export const CONVERSION_TARGET_NOT_FOUND = 'Conversion target not found';

/** Poll (`community_lineup_matches`) statuses that still accept a group. */
export const OPEN_POLL_STATUSES = ['suggested', 'scheduling'] as const;

/** Who is converting what, for the target check. */
interface TargetQuery {
  userId: number;
  gameId: number;
  now: Date;
}

/**
 * "Not yet ended": the event's end — `extended_until` when an in-progress
 * event was extended, else the scheduled end — is still after `now`. The
 * clock binds as an ISO string; postgres-js rejects a raw `Date` here.
 *
 * @param now - Injected clock.
 * @returns The predicate for `events`.
 */
export function eventStillRunning(now: Date): SQL {
  return sql`COALESCE(${schema.events.extendedUntil}, upper(${schema.events.duration})) > ${now.toISOString()}::timestamp`;
}

/**
 * Not an ended ad-hoc session — `isEventOver` treats `ad_hoc_status = 'ended'`
 * as over even while `extended_until` is still ahead.
 */
function adHocNotEnded(): SQL | undefined {
  return or(
    isNull(schema.events.adHocStatus),
    ne(schema.events.adHocStatus, 'ended'),
  );
}

/** The caller's member signup (signed up / tentative) on the event. */
function eventSignupOf(db: LfgDb, eventId: number, userId: number) {
  return db
    .select({ id: schema.eventSignups.id })
    .from(schema.eventSignups)
    .where(
      and(
        eq(schema.eventSignups.eventId, eventId),
        eq(schema.eventSignups.userId, userId),
        inArray(schema.eventSignups.status, [...EVENT_MEMBER_SIGNUP_STATUSES]),
      ),
    );
}

/** The event when it is this game's, live, and the caller's or joined. */
async function eventIsConvertible(
  db: LfgDb,
  eventId: number,
  { userId, gameId, now }: TargetQuery,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.id, eventId),
        eq(schema.events.gameId, gameId),
        isNull(schema.events.cancelledAt),
        eventStillRunning(now),
        adHocNotEnded(),
        or(
          eq(schema.events.creatorId, userId),
          exists(eventSignupOf(db, eventId, userId)),
        ),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The caller's match-member row on the poll. */
function pollMembershipOf(db: LfgDb, pollId: number, userId: number) {
  const mm = schema.communityLineupMatchMembers;
  return db
    .select({ id: mm.id })
    .from(mm)
    .where(and(eq(mm.matchId, pollId), eq(mm.userId, userId)));
}

/**
 * The poll's LATEST proposed time, as a one-element list (none = no slots).
 * ROK-1607's "every time has passed" holds exactly when the latest has, so
 * `pollStatusFromMatch` reads the same answer as from every slot.
 */
async function latestSlotTime(db: LfgDb, pollId: number): Promise<Date[]> {
  const slots = schema.communityLineupScheduleSlots;
  const rows = await db
    .select({ at: slots.proposedTime })
    .from(slots)
    .where(eq(slots.matchId, pollId))
    .orderBy(desc(slots.proposedTime))
    .limit(1);
  return rows.map((r) => r.at);
}

/** What `pollStatusFromMatch` needs from the match and its lineup. */
const POLL_LIFECYCLE_COLUMNS = {
  matchStatus: schema.communityLineupMatches.status,
  linkedEventId: schema.communityLineupMatches.linkedEventId,
  lineupStatus: schema.communityLineups.status,
  phaseDeadline: schema.communityLineups.phaseDeadline,
};

/** The poll's lifecycle row when it is this game's and the caller's or joined. */
async function ownPollRow(
  db: LfgDb,
  pollId: number,
  { userId, gameId }: TargetQuery,
) {
  const m = schema.communityLineupMatches;
  const lineups = schema.communityLineups;
  const [row] = await db
    .select(POLL_LIFECYCLE_COLUMNS)
    .from(m)
    .innerJoin(lineups, eq(lineups.id, m.lineupId))
    .where(
      and(
        eq(m.id, pollId),
        eq(m.gameId, gameId),
        inArray(m.status, [...OPEN_POLL_STATUSES]),
        ne(lineups.status, 'archived'),
        or(
          eq(lineups.createdBy, userId),
          exists(pollMembershipOf(db, pollId, userId)),
        ),
      ),
    )
    .limit(1);
  return row;
}

/**
 * The poll when it is this game's, the caller's or joined, and OPEN by the
 * one lifecycle rule (`pollStatusFromMatch`): a passed deadline or a poll
 * whose every time has passed is closed, whatever the match status says.
 */
async function pollIsConvertible(
  db: LfgDb,
  pollId: number,
  q: TargetQuery,
): Promise<boolean> {
  const row = await ownPollRow(db, pollId, q);
  if (row === undefined) return false;
  const slotTimes = await latestSlotTime(db, pollId);
  return pollStatusFromMatch({ ...row, slotTimes, now: q.now }) === 'open';
}

/**
 * Refuse a target the caller may not convert into, with ONE 404 for every
 * reason (missing, other game, cancelled, ended/closed, not theirs).
 *
 * @param db - Drizzle handle.
 * @param userId - The caller.
 * @param gameId - The route's game.
 * @param target - Exactly one of `pollId` / `eventId` (the schema enforces it).
 * @param now - Injected clock.
 * @throws NotFoundException `Conversion target not found`.
 */
export async function requireConvertibleTarget(
  db: LfgDb,
  userId: number,
  gameId: number,
  target: LfgConversionTarget,
  now: Date = new Date(),
): Promise<void> {
  const q: TargetQuery = { userId, gameId, now };
  const ok =
    target.pollId !== undefined
      ? await pollIsConvertible(db, target.pollId, q)
      : target.eventId !== undefined &&
        (await eventIsConvertible(db, target.eventId, q));
  if (!ok) throw new NotFoundException(CONVERSION_TARGET_NOT_FOUND);
}
