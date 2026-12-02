/**
 * Who may convert an LFG group (moved out of `lfg-write.helpers.ts` for the
 * 300-line cap when ROK-2331 added the event-creator path).
 */
import { ForbiddenException } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  notExists,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { SignupStatus } from '@raid-ledger/contract';
import * as schema from '../drizzle/schema';
import type { LfgDb } from './lfg-query.helpers';
import type { LfgConversionTarget } from './lfg-write.helpers';
import { convertedToTarget } from './lfg-provenance.helpers';
import {
  groupScopeFilter,
  type LfgGroupScope,
} from './lfg-group-scope.helpers';

/** What {@link resolveConvertRole} found. */
export type LfgConvertRole = 'member' | 'event-member' | 'retry' | null;

/**
 * `event_signups.status` values that make a user a member of the event
 * (ROK-2331): attending or maybe. `declined` / `roached_out` / `departed`
 * are a withdrawal, not membership.
 */
export const EVENT_MEMBER_SIGNUP_STATUSES = [
  'signed_up',
  'tentative',
] as const satisfies readonly SignupStatus[];

/**
 * The caller's standing to convert this game's group RIGHT NOW.
 *
 *   - `'member'` — they hold a live active intent on the game, so they may
 *     convert the current live group.
 *   - `'event-member'` — ROK-2331: a still-unexpired `cleared` intent in the
 *     group when the caller is a member of the target EVENT — the creator of
 *     an event is signed up by `POST /events`, whose `signup.created` listener
 *     clears their hand before they can convert. The convert then CLAIMS that
 *     hand ({@link claimClearedHand}), so the next call is a `'retry'`.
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
  if (await hasLiveHand(db, userId, gameId, scope)) return 'member';
  const retried = and(
    eq(schema.lfgIntents.status, 'converted'),
    convertedToTarget(target),
    groupScopeFilter(scope),
  );
  if (await hasIntentRow(db, userId, gameId, retried)) return 'retry';
  const cleared = await isClearedEventMember(db, userId, gameId, target, scope);
  return cleared ? 'event-member' : null;
}

/**
 * The caller holds a live (active, unexpired) hand in `scope` — the
 * `'member'` test, re-run by the convert under the game lock (f2331c P2).
 *
 * @param db - Drizzle handle (the convert transaction, under the lock).
 * @param userId - Caller.
 * @param gameId - Game to check.
 * @param scope - The group (null = the whole game).
 */
export function hasLiveHand(
  db: LfgDb,
  userId: number,
  gameId: number,
  scope: LfgGroupScope,
): Promise<boolean> {
  const live = and(
    eq(schema.lfgIntents.status, 'active'),
    gt(schema.lfgIntents.expiresAt, new Date()),
    groupScopeFilter(scope),
  );
  return hasIntentRow(db, userId, gameId, live);
}

/**
 * {@link resolveConvertRole}, 403ing a bystander (moved out of
 * `lfg.service.ts` for its 300-line cap).
 *
 * ROK-2326 (operator ruling 2026-12-02): a `'retry'` — the caller's only row
 * already converted into this target, no live hand — is refused too. It used
 * to answer an idempotent `{ converted: 0 }`; now only a caller holding a live
 * hand (or a claimable cleared one) is in the group. The target check has
 * already passed, so the 403 reveals nothing about the target.
 *
 * @returns The caller's role — `'member'` or `'event-member'`.
 * @throws ForbiddenException when the caller is not in the group.
 */
export async function authorizeConvert(
  db: LfgDb,
  userId: number,
  gameId: number,
  target: LfgConversionTarget,
  scope: LfgGroupScope,
): Promise<'member' | 'event-member'> {
  const role = await resolveConvertRole(db, userId, gameId, target, scope);
  if (role === null || role === 'retry') {
    throw new ForbiddenException(
      'Only a member of this LFG group can convert it',
    );
  }
  return role;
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
    inArray(schema.eventSignups.status, [...EVENT_MEMBER_SIGNUP_STATUSES]),
  );
}

/**
 * ROK-2331 f2331 MAJOR-1 — inside the convert's locked transaction, flip the
 * event member's qualifying cleared hand to `converted` into this event, so
 * a repeat convert resolves to `'retry'` instead of sweeping hands raised
 * since. Membership is re-checked here, under the lock.
 *
 * f2331b P2-2: exactly ONE row is claimed — the newest qualifying cleared
 * hand in scope (a null scope = the fold, still one row) — and none at all
 * once the caller already has a row converted into this event in scope (their
 * live hand, or an earlier claim), so the roster lists them once.
 *
 * @param db - The convert transaction.
 * @param userId - The caller.
 * @param gameId - Game being converted.
 * @param target - The conversion target (a poll target claims nothing).
 * @param scope - The group being converted.
 * @returns Rows claimed (0 or 1); 0 = nothing left to claim.
 */
export async function claimClearedHand(
  db: LfgDb,
  userId: number,
  gameId: number,
  target: LfgConversionTarget,
  scope: LfgGroupScope,
): Promise<number> {
  const eventId = target.eventId;
  if (target.pollId !== undefined || eventId === undefined) return 0;
  const pick = claimableHand(db, userId, gameId, eventId, scope);
  const rows = await db
    .update(schema.lfgIntents)
    .set({
      status: 'converted',
      convertedToPollId: null,
      convertedToEventId: eventId,
      convertedAt: sql`statement_timestamp()`, // TDB:953
    })
    .where(inArray(schema.lfgIntents.id, pick))
    .returning({ id: schema.lfgIntents.id });
  return rows.length;
}

/**
 * The one row {@link claimClearedHand} may flip: the caller's newest
 * qualifying cleared hand, while they are a member of the event and have no
 * row converted into it yet. Every predicate binds constants, so the nested
 * `lfg_intents` references resolve to their own subquery.
 */
function claimableHand(
  db: LfgDb,
  userId: number,
  gameId: number,
  eventId: number,
  scope: LfgGroupScope,
) {
  const member = db
    .select({ id: schema.eventSignups.id })
    .from(schema.eventSignups)
    .where(callerSignup(userId, eventId));
  const already = db
    .select({ id: schema.lfgIntents.id })
    .from(schema.lfgIntents)
    .where(convertedInto(userId, gameId, eventId, scope));
  return db
    .select({ id: schema.lfgIntents.id })
    .from(schema.lfgIntents)
    .where(
      and(
        clearedHand(userId, gameId, scope),
        exists(member),
        notExists(already),
      ),
    )
    .orderBy(desc(schema.lfgIntents.createdAt), desc(schema.lfgIntents.id))
    .limit(1);
}

/** The caller's row(s) already converted into `eventId`, inside `scope`. */
function convertedInto(
  userId: number,
  gameId: number,
  eventId: number,
  scope: LfgGroupScope,
): SQL | undefined {
  return and(
    eq(schema.lfgIntents.userId, userId),
    eq(schema.lfgIntents.gameId, gameId),
    eq(schema.lfgIntents.status, 'converted'),
    eq(schema.lfgIntents.convertedToEventId, eventId),
    groupScopeFilter(scope),
  );
}

/** The caller's member signup on `eventId` — uncorrelated (constants only). */
function callerSignup(userId: number, eventId: number): SQL | undefined {
  return and(
    eq(schema.eventSignups.userId, userId),
    eq(schema.eventSignups.eventId, eventId),
    inArray(schema.eventSignups.status, [...EVENT_MEMBER_SIGNUP_STATUSES]),
  );
}

/**
 * The caller's unexpired `cleared` hand on the game, inside `scope`.
 *
 * `cleared_reason IS NULL` is exactly what the `signup.created` listener
 * writes (`clearIntent`); a `sibling_locked_in` clear — the hand consumed by
 * locking into ANOTHER group — never qualifies (f2331 MINOR-1). A user's own
 * Withdraw also goes through `clearIntent` and writes the same NULL: telling
 * the two apart needs a new `cleared_reason` value (a migration, since the
 * CHECK allows only `sibling_locked_in`), so a withdrawn-but-unexpired hand of
 * an event member still qualifies, per the "member of the TARGET event"
 * ruling. The unexpired and membership requirements bound it.
 */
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
    isNull(schema.lfgIntents.clearedReason),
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
