/**
 * ROK-2372 — the expired-poll lock-in (`createLockedInEvent`) of an LFG-born
 * poll. Kept out of `scheduling-event.helpers.ts` for the 300-line cap.
 *
 * The server builds this event's DTO itself, so nobody edited anything: the
 * grouping adapter's instance, roster and title win (spec D5, operator Q4),
 * exactly like start-now's `withLfgLockInPatch`. The voters sign up with their
 * hand's character/roles (D9, operator Q1). Both reads degrade to "no LFG"
 * on any miss or failure; the lock-in itself never fails because of them.
 */
import type { CreateEventDto, CreateSignupDto } from '@raid-ledger/contract';
import { withLfgLockInPatch } from '../../events/event-create-lfg.helpers';
import type { LfgPollCarryoverDeps } from '../../lfg/lfg-poll-carryover.helpers';
import { loadLfgPollCarryover } from '../../lfg/lfg-poll-carryover.helpers';
import { loadLfgPollLockInPatch } from '../../lfg/lfg-poll-group.helpers';

/**
 * The server-built lock-in DTO with the poll's LFG group patch applied, or
 * the DTO unchanged when the poll has no single keyed group.
 *
 * @param deps - Db, the plugin registry and a logger.
 * @param matchId - The poll being locked in.
 * @param dto - `buildCreateEventDto(...)`.
 */
export async function withLfgPollPatch(
  deps: LfgPollCarryoverDeps,
  matchId: number,
  dto: CreateEventDto,
): Promise<CreateEventDto> {
  const found = await loadLfgPollLockInPatch(deps, matchId);
  // `withLfgLockInPatch` reads title/slotConfig/contentInstances only; the
  // patch's carryover is ignored here (the voters' come from the carryover read).
  return found === null ? dto : withLfgLockInPatch(dto, found.patch);
}

/**
 * userId → the hand's character/roles for the slot's voters; empty for a
 * plain poll, a plugin that is off or a failed read.
 *
 * @param deps - Db, the plugin registry and a logger.
 * @param matchId - The poll being locked in.
 * @param voters - The slot's yes-voters.
 */
export function lfgPollVoterCarryover(
  deps: LfgPollCarryoverDeps,
  matchId: number,
  voters: readonly { userId: number }[],
): Promise<Map<number, CreateSignupDto>> {
  return loadLfgPollCarryover(
    deps,
    matchId,
    voters.map((v) => v.userId),
  );
}
