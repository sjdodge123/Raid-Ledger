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
 * event not cancelled and not yet ended; a poll still open) and the caller's
 * own (creator) or joined (event: a member signup; poll: a match member). Every
 * miss is the SAME 404, so the endpoint no longer says whether an id exists,
 * belongs to another game, or belongs to someone else.
 */
import { NotFoundException } from '@nestjs/common';
import { and, eq, exists, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import type { LfgDb } from './lfg-query.helpers';
import type { LfgConversionTarget } from './lfg-write.helpers';
import { EVENT_MEMBER_SIGNUP_STATUSES } from './lfg-convert-role.helpers';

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

/** The event when it is this game's, live, and the caller's or joined. */
async function eventIsConvertible(
  db: LfgDb,
  eventId: number,
  { userId, gameId, now }: TargetQuery,
): Promise<boolean> {
  const joined = db
    .select({ id: schema.eventSignups.id })
    .from(schema.eventSignups)
    .where(
      and(
        eq(schema.eventSignups.eventId, eventId),
        eq(schema.eventSignups.userId, userId),
        inArray(schema.eventSignups.status, [...EVENT_MEMBER_SIGNUP_STATUSES]),
      ),
    );
  const [row] = await db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.id, eventId),
        eq(schema.events.gameId, gameId),
        isNull(schema.events.cancelledAt),
        gt(sql`upper(${schema.events.duration})`, sql`${now}::timestamp`),
        or(eq(schema.events.creatorId, userId), exists(joined)),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The poll when it is this game's, open, and the caller's or joined. */
async function pollIsConvertible(
  db: LfgDb,
  pollId: number,
  { userId, gameId }: TargetQuery,
): Promise<boolean> {
  const m = schema.communityLineupMatches;
  const joined = db
    .select({ id: schema.communityLineupMatchMembers.id })
    .from(schema.communityLineupMatchMembers)
    .where(
      and(
        eq(schema.communityLineupMatchMembers.matchId, pollId),
        eq(schema.communityLineupMatchMembers.userId, userId),
      ),
    );
  const [row] = await db
    .select({ id: m.id })
    .from(m)
    .innerJoin(
      schema.communityLineups,
      eq(schema.communityLineups.id, m.lineupId),
    )
    .where(
      and(
        eq(m.id, pollId),
        eq(m.gameId, gameId),
        inArray(m.status, [...OPEN_POLL_STATUSES]),
        ne(schema.communityLineups.status, 'archived'),
        or(eq(schema.communityLineups.createdBy, userId), exists(joined)),
      ),
    )
    .limit(1);
  return row !== undefined;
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
