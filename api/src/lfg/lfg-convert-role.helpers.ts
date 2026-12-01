/**
 * Who may convert an LFG group (moved out of `lfg-write.helpers.ts` for the
 * 300-line cap when ROK-2331 added the event-creator path).
 */
import { and, eq, gt, inArray, type SQL } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import type { LfgDb } from './lfg-query.helpers';
import type { LfgConversionTarget } from './lfg-write.helpers';
import { convertedToTarget } from './lfg-provenance.helpers';
import {
  groupScopeFilter,
  type LfgGroupScope,
} from './lfg-group-scope.helpers';

/** What {@link resolveConvertRole} found. */
export type LfgConvertRole = 'member' | 'retry' | null;

/**
 * `event_signups.status` values that make a user a member of the event
 * (ROK-2331): attending or maybe. `declined` / `roached_out` / `departed`
 * are a withdrawal, not membership.
 */
export const EVENT_MEMBER_SIGNUP_STATUSES = ['signed_up', 'tentative'];

/**
 * The caller's standing to convert this game's group RIGHT NOW.
 *
 *   - `'member'` — they hold a live active intent on the game, so they may
 *     convert the current live group. ROK-2331: ALSO a still-unexpired
 *     `cleared` intent in the group when the caller is a member of the target
 *     EVENT — the creator of an event is signed up by `POST /events`, whose
 *     `signup.created` listener clears their hand before they can convert.
 *   - `'retry'`  — their only qualifying row already converted into *this
 *     exact target*: a retry of their own call. It must stay idempotent rather
 *     than 403, but it grants NO authority over whoever is live now — otherwise
 *     a former participant could flip a later group into their stale target.
 *   - `null`     — neither; a bystander.
 *
 * A `converted` row pointing at some OTHER poll/event is a past group and
 * grants nothing (Codex P1-b).
 *
 * @param db - Drizzle handle.
 * @param userId - Caller.
 * @param gameId - Game to check.
 * @param target - The conversion target from the request.
 * @param scope - ROK-2352: the group being converted; only a row IN it
 *   counts (null = the whole game: the fold and pre-group callers).
 */
export async function resolveConvertRole(
  db: LfgDb,
  userId: number,
  gameId: number,
  target: LfgConversionTarget,
  scope: LfgGroupScope = null,
): Promise<LfgConvertRole> {
  const live = and(
    eq(schema.lfgIntents.status, 'active'),
    gt(schema.lfgIntents.expiresAt, new Date()),
    groupScopeFilter(scope),
  );
  if (await hasIntentRow(db, userId, gameId, live)) return 'member';
  const retried = and(
    eq(schema.lfgIntents.status, 'converted'),
    convertedToTarget(target),
    groupScopeFilter(scope),
  );
  if (await hasIntentRow(db, userId, gameId, retried)) return 'retry';
  const cleared = await isClearedEventMember(db, userId, gameId, target, scope);
  return cleared ? 'member' : null;
}

/**
 * ROK-2331: the caller's hand in the group was cleared (not expired) and they
 * are a member of the target event. Event targets only — a poll has no
 * signups, so a poll target never qualifies this way.
 */
async function isClearedEventMember(
  db: LfgDb,
  userId: number,
  gameId: number,
  target: LfgConversionTarget,
  scope: LfgGroupScope,
): Promise<boolean> {
  const eventId = target.eventId;
  if (target.pollId !== undefined || eventId === undefined) return false;
  const [row] = await db
    .select({ id: schema.lfgIntents.id })
    .from(schema.lfgIntents)
    .innerJoin(schema.eventSignups, eventMembership(eventId))
    .where(clearedHand(userId, gameId, scope))
    .limit(1);
  return row !== undefined;
}

/** Join condition: the intent holder's member signup on `eventId`. */
function eventMembership(eventId: number): SQL | undefined {
  return and(
    eq(schema.eventSignups.userId, schema.lfgIntents.userId),
    eq(schema.eventSignups.eventId, eventId),
    inArray(schema.eventSignups.status, EVENT_MEMBER_SIGNUP_STATUSES),
  );
}

/** The caller's unexpired `cleared` hand on the game, inside `scope`. */
function clearedHand(
  userId: number,
  gameId: number,
  scope: LfgGroupScope,
): SQL | undefined {
  return and(
    eq(schema.lfgIntents.userId, userId),
    eq(schema.lfgIntents.gameId, gameId),
    eq(schema.lfgIntents.status, 'cleared'),
    gt(schema.lfgIntents.expiresAt, new Date()),
    groupScopeFilter(scope),
  );
}

/** True when the caller has at least one row on the game matching `filter`. */
async function hasIntentRow(
  db: LfgDb,
  userId: number,
  gameId: number,
  filter: SQL | undefined,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.lfgIntents.id })
    .from(schema.lfgIntents)
    .where(
      and(
        eq(schema.lfgIntents.userId, userId),
        eq(schema.lfgIntents.gameId, gameId),
        filter,
      ),
    )
    .limit(1);
  return row !== undefined;
}
