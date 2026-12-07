/**
 * TDB:1443 — `assembleSchedulePollResponse` runs the viewer's slot-conflict
 * lookup in parallel with the votes -> terminal-state chain. Terminal state
 * needs `votes`, so only `findSlotConflicts` can overlap it.
 */
jest.mock('./scheduling-query.helpers', () => ({
  findScheduleVotes: jest.fn(),
  findLineupPollMeta: jest.fn(),
  findScheduleSlots: jest.fn(),
  countUniqueVoters: jest.fn(),
  findFollowupSourceEventId: jest.fn(),
}));
jest.mock('./scheduling-conflict.helpers', () => ({
  findSlotConflicts: jest.fn(),
}));
jest.mock('./scheduling-poll-state.helpers', () => ({
  resolvePollTerminalState: jest.fn(),
}));
jest.mock('./scheduling-response.helpers', () => ({
  buildPollResponse: jest.fn().mockReturnValue({}),
  deriveIsStandalone: jest.fn().mockReturnValue(false),
}));
jest.mock('./scheduling-event.helpers', () => ({ resolveGameInfo: jest.fn() }));
jest.mock('../lineups-match-query.helpers', () => ({
  findMatchMembers: jest.fn(),
}));
jest.mock('./scheduling-poll-lfg.helpers', () => ({
  loadMatchLfgGroup: jest.fn(),
}));

import {
  findScheduleVotes,
  findLineupPollMeta,
  findScheduleSlots,
  countUniqueVoters,
  findFollowupSourceEventId,
} from './scheduling-query.helpers';
import { resolveGameInfo } from './scheduling-event.helpers';
import { findMatchMembers } from '../lineups-match-query.helpers';
import { loadMatchLfgGroup } from './scheduling-poll-lfg.helpers';
import { findSlotConflicts } from './scheduling-conflict.helpers';
import { resolvePollTerminalState } from './scheduling-poll-state.helpers';
import {
  assembleSchedulePollResponse,
  loadSchedulePollInputs,
} from './scheduling-poll-page.helpers';

const slots = [{ id: 11 }, { id: 12 }];
const inputs = {
  pollMatch: { status: 'scheduling', linkedEventId: null },
  lineup: undefined,
  members: [],
  slots,
  voterCount: 3,
} as unknown as Parameters<typeof assembleSchedulePollResponse>[1];

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('assembleSchedulePollResponse (TDB:1443)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (resolvePollTerminalState as jest.Mock).mockResolvedValue({});
  });

  it('starts findSlotConflicts before the votes query settles', async () => {
    const votes = deferred<unknown[]>();
    (findScheduleVotes as jest.Mock).mockReturnValue(votes.promise);
    (findSlotConflicts as jest.Mock).mockResolvedValue([{ slotId: 12 }]);

    const pending = assembleSchedulePollResponse(
      {} as never,
      inputs,
      5,
      'member',
      jest.fn(),
    );
    await Promise.resolve();
    const startedBeforeVotes = (findSlotConflicts as jest.Mock).mock.calls
      .length;
    votes.resolve([]);
    const result = await pending;

    expect(startedBeforeVotes).toBe(1);
    expect(findSlotConflicts).toHaveBeenCalledWith({}, 5, slots);
    expect(result.conflictingSlotIds).toEqual([12]);
  });

  it('skips the conflict lookup for an anonymous viewer', async () => {
    (findScheduleVotes as jest.Mock).mockResolvedValue([]);

    const result = await assembleSchedulePollResponse(
      {} as never,
      inputs,
      null,
      null,
      jest.fn(),
    );

    expect(findSlotConflicts).not.toHaveBeenCalled();
    expect(resolvePollTerminalState).toHaveBeenCalledWith(
      {},
      inputs.pollMatch,
      undefined,
      slots,
      null,
      [],
    );
    expect(result.slotConflicts).toBeUndefined();
  });
});

describe('loadSchedulePollInputs — the LFG group read (ROK-2372 review m1)', () => {
  const match = { gameId: 3, lineupId: 4, linkedEventId: null };
  const group = { key: 'dungeon:36', label: 'The Deadmines' };

  beforeEach(() => {
    jest.clearAllMocks();
    (findLineupPollMeta as jest.Mock).mockResolvedValue([{ createdBy: 9 }]);
    (findMatchMembers as jest.Mock).mockResolvedValue([]);
    (findScheduleSlots as jest.Mock).mockResolvedValue([]);
    (countUniqueVoters as jest.Mock).mockResolvedValue(0);
    (findFollowupSourceEventId as jest.Mock).mockResolvedValue(null);
    (loadMatchLfgGroup as jest.Mock).mockResolvedValue(group);
  });

  it('starts the LFG group read alongside the other queries, not after them', async () => {
    const gameInfo = deferred<{ gameName: string }>();
    (resolveGameInfo as jest.Mock).mockReturnValue(gameInfo.promise);
    const lfg = { logger: { warn: jest.fn() } } as never;

    const pending = loadSchedulePollInputs({} as never, match, 7, lfg);
    await Promise.resolve();
    const startedBeforeOthers = (loadMatchLfgGroup as jest.Mock).mock.calls
      .length;
    gameInfo.resolve({ gameName: 'G' });
    const { pollMatch } = await pending;

    expect(startedBeforeOthers).toBe(1);
    expect(loadMatchLfgGroup).toHaveBeenCalledWith(
      { logger: expect.anything(), db: {} },
      7,
      null,
    );
    expect(pollMatch.lfgGroup).toEqual(group);
  });

  it('skips the read and gives null without LFG deps', async () => {
    (resolveGameInfo as jest.Mock).mockResolvedValue({ gameName: 'G' });

    const { pollMatch } = await loadSchedulePollInputs({} as never, match, 7);

    expect(loadMatchLfgGroup).not.toHaveBeenCalled();
    expect(pollMatch.lfgGroup).toBeNull();
  });
});
