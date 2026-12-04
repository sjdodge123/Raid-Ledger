/**
 * Poll-page data loading for `SchedulingService.getSchedulePoll`.
 *
 * Lives in its own module rather than `scheduling-query.helpers` because it
 * composes queries from three helper modules — and `scheduling-event.helpers`
 * already imports `scheduling-query.helpers`, so putting it there would close
 * an import cycle.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { SchedulePollPageResponseDto } from '@raid-ledger/contract';
import type * as schema from '../../drizzle/schema';
import { findMatchMembers } from '../lineups-match-query.helpers';
import { resolveGameInfo } from './scheduling-event.helpers';
import {
  findLineupPollMeta,
  findScheduleSlots,
  countUniqueVoters,
  findFollowupSourceEventId,
  findScheduleVotes,
} from './scheduling-query.helpers';
import { findSlotConflicts } from './scheduling-conflict.helpers';
import {
  buildPollResponse,
  deriveIsStandalone,
} from './scheduling-response.helpers';
import {
  resolvePollTerminalState,
  type PollLineupContext,
} from './scheduling-poll-state.helpers';
import {
  loadPollHubView,
  stampHubMembers,
  type HubMembersAmong,
} from './scheduling-poll-hub.helpers';
import { shareFieldsForViewer } from '../standalone-poll/standalone-poll-share.helpers';
import { lockInRecoverableField } from './scheduling-lockin-recovery.helpers';
import type { LfgPollCarryoverDeps } from '../../lfg/lfg-poll-carryover.helpers';
import { loadMatchLfgGroup } from './scheduling-poll-lfg.helpers';

type Db = PostgresJsDatabase<typeof schema>;
type TerminalArgs = Parameters<typeof resolvePollTerminalState>;

/**
 * Load every independent input the poll page needs in one parallel round and
 * fold the per-match metadata onto the match row, ready for
 * `buildPollResponse`. `followupForEventId` is the ended event behind a
 * post-event follow-up poll (null for ordinary polls) — it drives the
 * create-form prefill when the organizer locks a time in.
 */
export async function loadSchedulePollInputs<
  M extends { gameId: number; lineupId: number; linkedEventId: number | null },
>(
  db: Db,
  match: M,
  matchId: number,
  lfg: Omit<LfgPollCarryoverDeps, 'db'> | null = null,
) {
  const [
    gameInfo,
    [lineup],
    members,
    slots,
    voterCount,
    followupForEventId,
    lfgGroup,
  ] = await Promise.all([
    resolveGameInfo(db, match.gameId),
    findLineupPollMeta(db, match.lineupId),
    findMatchMembers(db, [matchId]),
    findScheduleSlots(db, matchId),
    countUniqueVoters(db, matchId),
    findFollowupSourceEventId(db, matchId),
    // ROK-2372: the LFG group this poll came from (drives the lock-in
    // pre-fill). Independent of the rows above, so it joins the same round.
    lfg
      ? loadMatchLfgGroup({ ...lfg, db }, matchId, match.linkedEventId)
      : null,
  ]);
  const pollMatch = {
    ...match,
    ...gameInfo,
    lineupCreatedById: lineup?.createdBy ?? null,
    followupForEventId,
    lfgGroup,
  };
  return { pollMatch, lineup, members, slots, voterCount };
}

/**
 * Assemble the poll-page response from the loaded inputs (ROK-1545).
 *
 * Lives here rather than in the service so `getSchedulePoll` stays a guard
 * clause plus two calls — the terminal-state resolution added by ROK-1545
 * pushed `scheduling.service.ts` over the 300-line lint cap.
 *
 * @param db - Drizzle database handle.
 * @param inputs - The rows `loadSchedulePollInputs` returned.
 * @param userId - The authenticated viewer, or null when anonymous.
 * @param callerRole - The viewer's role, for the role-aware `canVote`.
 * @param hubMembersAmong - ROK-2212: hub membership by kind, batched, for voter flags.
 * @returns The full poll page response, terminal-state fields included.
 */
export async function assembleSchedulePollResponse(
  db: Db,
  inputs: {
    pollMatch: Parameters<typeof buildPollResponse>[0] & {
      status: string;
      linkedEventId: number | null;
      cancellationReason?: string | null;
      lockInClaimedAt?: Date | null;
    };
    lineup:
      | (PollLineupContext & {
          phaseDurationOverride?: unknown;
          shareToken?: string | null;
          guildId?: number | null;
        })
      | undefined;
    members: Parameters<typeof buildPollResponse>[1];
    slots: Parameters<typeof buildPollResponse>[2];
    voterCount: number;
  },
  userId: number | null,
  callerRole: string | null,
  hubMembersAmong: HubMembersAmong,
): Promise<SchedulePollPageResponseDto> {
  const { pollMatch, lineup, members, slots, voterCount } = inputs;
  // TDB:1443: the viewer's conflict lookup is independent of the votes ->
  // terminal-state chain (terminal state needs `votes`), so overlap the two.
  const viewer = userId ? { id: userId, role: callerRole } : null;
  const [slotConflicts, { votes, terminal }, hubView] = await Promise.all([
    userId ? findSlotConflicts(db, userId, slots) : undefined,
    loadVotesAndTerminalState(db, pollMatch, lineup, slots, viewer),
    loadPollHubView(
      db,
      lineup?.guildId ?? null,
      userId,
      slots.map((s) => s.id),
      hubMembersAmong,
    ),
  ]);
  const base = buildPollResponse(
    pollMatch,
    members,
    slots,
    votes,
    userId,
    lineup?.status ?? 'decided',
    deriveIsStandalone(lineup?.phaseDurationOverride),
  );
  return {
    ...terminal,
    ...base,
    // ROK-1893 P3: hub header + per-voter member flags (null when no visible hub).
    slots: stampHubMembers(base.slots, hubView.memberIds),
    hub: hubView.hub,
    uniqueVoterCount: voterCount,
    conflictingSlotIds: slotConflicts?.map((c) => c.slotId),
    slotConflicts,
    phaseDeadline: lineup?.phaseDeadline
      ? lineup.phaseDeadline.toISOString()
      : null,
    // ROK-1750: the view guard already limited a private poll's viewers to
    // creator / invitee / admin — only they reach this with a token.
    ...shareFieldsForViewer(lineup ?? {}, userId),
    // ROK-2033: admins see the "reopen a stalled lock-in" action.
    ...lockInRecoverableField(pollMatch, callerRole),
  };
}

/** Votes, then the terminal state that is derived from them (TDB:1443). */
async function loadVotesAndTerminalState(
  db: Db,
  pollMatch: TerminalArgs[1],
  lineup: TerminalArgs[2],
  slots: TerminalArgs[3],
  viewer: TerminalArgs[4],
) {
  const votes = await findScheduleVotes(
    db,
    slots.map((s) => s.id),
  );
  const terminal = await resolvePollTerminalState(
    db,
    pollMatch,
    lineup,
    slots,
    viewer,
    votes,
  );
  return { votes, terminal };
}
