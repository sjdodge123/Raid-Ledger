/**
 * ROK-2352 P2-8 — a convert (`POST /lfg/:gameId/convert`) flips its group's
 * hands under the SAME per-game advisory lock every other LFG group write
 * takes (`createIntent`, the now-spawn), so a hand raised mid-convert either
 * lands before the flip (and converts) or after it (and stays live) — never
 * half of each.
 *
 * Kept out of `lfg.service.ts`, which sits at the 300-line cap.
 *
 * Ruled (APPLY): a convert to a poll does NOT clear the members' `now` hands
 * in other groups — unlike a Start now, nobody is playing yet.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import {
  groupScopeFilter,
  type LfgGroupScope,
} from './lfg-group-scope.helpers';
import type { LfgDb } from './lfg-query.helpers';
import {
  convertGroup,
  liveGroupRow,
  type LfgConversionTarget,
} from './lfg-write.helpers';
import { lfgGroupLockKey } from './lfg.constants';
import { claimClearedHand, hasLiveHand } from './lfg-convert-role.helpers';

/** ROK-2331 f2331b: who is converting, as {@link authorizeConvert} found. */
export interface LfgConvertCaller {
  userId: number;
  role: 'member' | 'event-member';
}

/** What a locked convert changed. */
export interface LfgConvertOutcome {
  /**
   * Distinct players whose live hands flipped — the `{ converted }` the
   * endpoint answers.
   */
  converted: number;
  /** The caller's cleared hand was claimed (f2331b P2-3: still a change). */
  claimed: boolean;
}

const NOTHING: LfgConvertOutcome = { converted: 0, claimed: false };

/**
 * Convert one group's live hands inside a transaction behind the game's group
 * lock.
 *
 * ROK-2331: the caller's cleared hand is claimed under the same lock.
 *   - `'event-member'` (they qualified only through it): claimed FIRST; if a
 *     concurrent call already claimed it, nothing converts (a retry).
 *   - `'member'` (f2331b P2-1): claimed AFTER the flip, whatever the pre-check
 *     saw, so a hand the signup listener cleared in between is not left
 *     behind. A hand the flip converted blocks the claim (one row per user).
 *   - f2331c P2: the `'event-member'` verdict is re-checked under the lock.
 *     A caller who re-raised their hand after the pre-check holds a LIVE hand
 *     now, so they take the `'member'` path: the flip converts the live hand,
 *     which blocks the claim, and the old cleared row stays put (one row).
 *
 * @param db - Drizzle handle; a transaction is opened here.
 * @param gameId - Game whose group converts.
 * @param target - The poll or event the group became.
 * @param scope - The group (null = every live hand of the game, the fold).
 * @param caller - The converting user (null = claim nothing).
 * @returns Distinct players converted, and whether the caller's hand was claimed
 *   (`{0, false}` = an idempotent retry that changed nothing).
 */
export function convertGroupLocked(
  db: LfgDb,
  gameId: number,
  target: LfgConversionTarget,
  scope: LfgGroupScope,
  caller: LfgConvertCaller | null = null,
): Promise<LfgConvertOutcome> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${lfgGroupLockKey(gameId)}))`,
    );
    const claim = (): Promise<number> =>
      caller === null
        ? Promise.resolve(0)
        : claimClearedHand(tx, caller.userId, gameId, target, scope);
    if (
      caller?.role === 'event-member' &&
      !(await hasLiveHand(tx, caller.userId, gameId, scope))
    ) {
      if ((await claim()) === 0) return NOTHING;
      const converted = await convertGroup(tx, gameId, target, scope);
      return { converted, claimed: true };
    }
    const converted = await convertGroup(tx, gameId, target, scope);
    return { converted, claimed: (await claim()) > 0 };
  });
}

/**
 * ROK-2352 (delta MAJOR 2) — a keyed ATTACH converts only the `now` hands it
 * signs up: the named users' live `now` hands in the group. The group's
 * tonight/week hands stay live, since a keyed Start now converts only the
 * starter and those players have no signup on the session.
 *
 * @param db - Drizzle handle (the spawn transaction).
 * @param gameId - Game whose group is attaching.
 * @param eventId - The open session the hands join.
 * @param scope - The keyed group.
 * @param userIds - The users being attached (empty → no-op).
 * @returns How many hands converted.
 */
export async function convertAttachedNowHands(
  db: LfgDb,
  gameId: number,
  eventId: number,
  scope: LfgGroupScope,
  userIds: number[],
): Promise<number> {
  if (userIds.length === 0) return 0;
  const rows = await db
    .update(schema.lfgIntents)
    .set({
      status: 'converted',
      convertedToPollId: null,
      convertedToEventId: eventId,
      convertedAt: sql`statement_timestamp()`, // TDB:953
    })
    .where(
      and(
        liveGroupRow(db, gameId, new Date()),
        groupScopeFilter(scope),
        eq(schema.lfgIntents.urgency, 'now'),
        inArray(schema.lfgIntents.userId, userIds),
      ),
    )
    .returning({ id: schema.lfgIntents.id });
  return rows.length;
}
