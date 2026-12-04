/**
 * ROK-2404 — closing a poll for a plan that has no Discord poll message
 * (null channel/message ids, e.g. a seeded demo plan). The results fetch used
 * `plan.pollChannelId!` / `plan.pollMessageId!`; it now mirrors
 * `fetchResultsOrThrow` (ROK-2350): no message → no votes → the no-winner
 * path, without asking Discord for a message that does not exist.
 */
import {
  processPollResults,
  type PlanOpsDeps,
} from './event-plans-ops.helpers';
import { fetchPollResults } from './event-plans-discord.helpers';
import { handleNoWinner } from './event-plans-lifecycle.helpers';

jest.mock('./event-plans-discord.helpers');
jest.mock('./event-plans-lifecycle.helpers');

const DB = { tag: 'db' };
const DISCORD = { tag: 'discord' };
const DEPS = { db: DB, discordClient: DISCORD } as unknown as PlanOpsDeps;

function makePlan(overrides: Record<string, unknown> = {}) {
  return {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    creatorId: 42,
    title: 'Raid Night',
    pollMode: 'standard',
    pollRound: 1,
    pollOptions: [
      { date: '2026-03-10T18:00:00.000Z', label: 'Monday Mar 10, 6:00 PM' },
      { date: '2026-03-11T18:00:00.000Z', label: 'Tuesday Mar 11, 6:00 PM' },
    ],
    pollChannelId: null,
    pollMessageId: null,
    status: 'polling',
    ...overrides,
  } as never;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('processPollResults — plan without a Discord poll (ROK-2404)', () => {
  it('never asks Discord for a missing message and closes as no votes', async () => {
    const plan = makePlan();

    await expect(processPollResults(DEPS, {}, plan)).resolves.toBeUndefined();

    expect(fetchPollResults).not.toHaveBeenCalled();
    expect(handleNoWinner).toHaveBeenCalledWith(DB, DISCORD, plan);
  });

  it('a half-set ref (channel but no message) is treated the same way', async () => {
    const plan = makePlan({ pollChannelId: 'chan-1' });

    await processPollResults(DEPS, {}, plan);

    expect(fetchPollResults).not.toHaveBeenCalled();
    expect(handleNoWinner).toHaveBeenCalledWith(DB, DISCORD, plan);
  });

  it('a plan with a poll message still reads its results from Discord', async () => {
    jest.mocked(fetchPollResults).mockResolvedValue(new Map());
    const plan = makePlan({ pollChannelId: 'chan-1', pollMessageId: 'msg-1' });

    await processPollResults(DEPS, {}, plan);

    expect(fetchPollResults).toHaveBeenCalledWith(
      DB,
      DISCORD,
      'chan-1',
      'msg-1',
    );
  });
});
