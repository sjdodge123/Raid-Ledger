/**
 * ROK-2372 — `MatchDetailResponseDto.lfgGroup` for the poll page. Its own
 * file so `scheduling-poll-page.helpers.ts` stays under the 300-line cap.
 */
import type { LfgPollGroupDto } from '@raid-ledger/contract';
import type { LfgPollCarryoverDeps } from '../../lfg/lfg-poll-carryover.helpers';
import {
  loadLfgPollLockInPatch,
  toLfgPollGroupDto,
} from '../../lfg/lfg-poll-group.helpers';

/**
 * The LFG group an unlocked poll was converted from, or null. A locked poll
 * (`linkedEventId` set) returns null: the event is the record now.
 *
 * @param deps - Db, the plugin registry and a logger.
 * @param matchId - The poll.
 * @param linkedEventId - The poll's linked event, when locked in.
 */
export async function loadMatchLfgGroup(
  deps: LfgPollCarryoverDeps,
  matchId: number,
  linkedEventId: number | null,
): Promise<LfgPollGroupDto | null> {
  if (linkedEventId !== null) return null;
  const found = await loadLfgPollLockInPatch(deps, matchId);
  return found === null ? null : toLfgPollGroupDto(found);
}
