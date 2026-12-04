/**
 * Provenance reads for a CONVERTED LFG group (ROK-1454 D5).
 *
 * A converted group is historical on TWO axes at once: `convertGroup`
 * (`lfg-write.helpers.ts`) flips every live row to `status = 'converted'` and
 * never resets `expires_at`. The live predicate family in
 * `lfg-query.helpers.ts` filters on BOTH (`status = 'active'` AND
 * `expires_at > now()`), so composing it here would return an empty roster and
 * the terminal Discord embed would silently lose every player. Round 1 of this
 * story did exactly that and was rejected for it.
 *
 * So this file reads by PROVENANCE — the `converted_to_poll_id` /
 * `converted_to_event_id` FKs the conversion wrote — and composes exactly one
 * thing from the live family: `eligibleUser()`. That one is deliberate. A
 * deactivated or banned player must not be named in a public channel message
 * (ROK-313 guard family), whatever the group's history says.
 *
 * Nothing here may import the live intent predicate; `lfg-provenance.helpers.spec.ts`
 * asserts that mechanically against this file's own source.
 *
 * The reads in `lfg-query.helpers.ts` are UNCHANGED by this story. They stay
 * correct for what they describe — a group that is live right now.
 */
import { and, asc, eq, type SQL } from 'drizzle-orm';
import type { LfgMemberDto } from '@raid-ledger/contract';
import * as schema from '../drizzle/schema';
import { MEMBER_COLUMNS, toMemberDto } from './lfg-member-projection.helpers';
import { eligibleUser, type LfgDb } from './lfg-query.helpers';
// Type-only: erased at compile time, so the `lfg-write.helpers` -> this-file
// import of `convertedToTarget` cannot become a runtime require cycle.
import type { ConvertLfgIntentsDto } from '@raid-ledger/contract';
import type { LfgConversionTarget } from './lfg-write.helpers';
import type { LfgGroupChangedPayload } from './lfg.constants';

/**
 * SQL predicate: an intent whose conversion provenance points at `target`.
 *
 * Moved verbatim out of `lfg-write.helpers.ts`, where it was private and only
 * `resolveConvertRole` could reach it. The `pollId !== undefined` tie-break is
 * part of the contract, not an accident: a caller passing both fields gets the
 * poll branch, exactly as before the move.
 *
 * Requires `lfg_intents` to be in the query.
 *
 * @param target - Exactly one of `pollId` / `eventId`, as `convertGroup` wrote it.
 * @returns The provenance equality condition.
 */
export function convertedToTarget(target: LfgConversionTarget): SQL {
  return target.pollId !== undefined
    ? eq(schema.lfgIntents.convertedToPollId, target.pollId)
    : eq(schema.lfgIntents.convertedToEventId, target.eventId as number);
}

/**
 * Roster of the group that converted into `target`, oldest intent first.
 *
 * Target-scoped rather than merely game-scoped: `lfg_intents` has no group id,
 * so `game_id + status = 'converted'` alone would sweep in every past group's
 * rows for that game. The FK is the only thing that identifies THIS group.
 *
 * @param db - Drizzle handle.
 * @param gameId - Game whose converted group to read.
 * @param target - The conversion target the group was converted into.
 * @returns The eligible members, each once, ordered by when they joined.
 */
export async function listConvertedGroupMembers(
  db: LfgDb,
  gameId: number,
  target: LfgConversionTarget,
): Promise<LfgMemberDto[]> {
  const rows = await db
    .select(MEMBER_COLUMNS)
    .from(schema.lfgIntents)
    .innerJoin(schema.users, eq(schema.users.id, schema.lfgIntents.userId))
    .where(
      and(
        eq(schema.lfgIntents.gameId, gameId),
        eq(schema.lfgIntents.status, 'converted'),
        convertedToTarget(target),
        eligibleUser(),
      ),
    )
    .orderBy(asc(schema.lfgIntents.createdAt), asc(schema.lfgIntents.id));
  // A player whose hands in two keyed groups converted together owns two
  // rows; list them once, at their oldest intent (TDB A2).
  const seen = new Set<number>();
  const unique: typeof rows = [];
  for (const row of rows) {
    if (seen.has(row.userId)) continue;
    seen.add(row.userId);
    unique.push(row);
  }
  return unique.map(toMemberDto);
}

/** The DTO's one supplied provenance id, without the absent one's key. */
export function toConversionTarget(
  dto: ConvertLfgIntentsDto,
): LfgConversionTarget {
  return {
    ...(dto.pollId !== undefined ? { pollId: dto.pollId } : {}),
    ...(dto.eventId !== undefined ? { eventId: dto.eventId } : {}),
  };
}

/**
 * ROK-2352 — the `converted` GROUP_CHANGED payload of a scoped convert: a
 * keyed group names itself so only its own board post re-renders.
 *
 * @param gameId - The game.
 * @param target - The poll/event the group converted into.
 * @param scope - The group converted (null / `''` = the whole-game post).
 */
export function convertedPayload(
  gameId: number,
  target: LfgConversionTarget,
  scope: string | null,
): LfgGroupChangedPayload {
  return {
    gameId,
    reason: 'converted',
    ...target,
    ...(scope ? { groupKey: scope } : {}),
  };
}
