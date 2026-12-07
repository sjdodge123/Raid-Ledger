/**
 * ROK-1428 Codex r10 P2 — a star on a game the voter had not approved inserts
 * a `community_lineup_votes` row (counted by `lineupVoteSignal`), so the star
 * path nudges the channel lifecycle after its transaction commits, exactly
 * like `toggleVote`. Clearing a star adds no activity and does not nudge.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import type { DiscordBotClientService } from '../discord-bot/discord-bot-client.service';
import type { GameActivityNudge } from '../discord-bot/channel-lifecycle/channel-lifecycle.nudge';
import type { LineupsService } from './lineups.service';
import { LineupStarService } from './lineup-star.service';
import * as autoAdvance from './lineups-auto-advance.helpers';
import * as voting from './lineups-voting.helpers';
import * as query from './lineups-query.helpers';
import * as response from './lineups-response.helpers';
import {
  accountBlockedError,
  assertAccountActive,
} from '../users/discord-account-status.helpers';

jest.mock('./lineups-voting.helpers');
jest.mock('./lineups-query.helpers');
jest.mock('./lineups-response.helpers');
jest.mock('./lineups-actions.helpers');
jest.mock('./lineups-eligibility.helpers');
jest.mock('./lineups-auto-advance.helpers');
jest.mock('../users/discord-account-status.helpers', () => ({
  ...jest.requireActual<object>('../users/discord-account-status.helpers'),
  assertAccountActive: jest.fn(),
}));

const DB = {} as unknown as PostgresJsDatabase<typeof schema>;
const BOT = { getGuild: () => null } as unknown as DiscordBotClientService;
const ADVANCE_DEPS = { db: DB };
const LINEUPS = {
  autoAdvanceDeps: () => ADVANCE_DEPS,
} as unknown as LineupsService;

function makeService(touch: jest.Mock): LineupStarService {
  const nudge = { touch } as unknown as GameActivityNudge;
  return new LineupStarService(DB, BOT, LINEUPS, nudge);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(query.findLineupById)
    .mockResolvedValue([
      { id: 1, status: 'voting', maxVotesPerPlayer: 3 },
    ] as never);
  jest.mocked(voting.isGameNominated).mockResolvedValue(true);
  jest.mocked(response.buildDetailResponse).mockResolvedValue({} as never);
});

describe('LineupStarService.setStar — lifecycle nudge (Codex r10 P2)', () => {
  it('a star (implicit approval) nudges the game after the write commits', async () => {
    const touch = jest.fn();
    jest.mocked(voting.setStar).mockResolvedValue('set');
    await makeService(touch).setStar(1, 7, 2);
    expect(touch).toHaveBeenCalledWith(7);
    const written = jest.mocked(voting.setStar).mock.invocationCallOrder[0];
    expect(touch.mock.invocationCallOrder[0]).toBeGreaterThan(written ?? 0);
  });

  it('clearing a star does not nudge', async () => {
    const touch = jest.fn();
    jest.mocked(voting.setStar).mockResolvedValue('cleared');
    await makeService(touch).setStar(1, null, 2);
    expect(touch).not.toHaveBeenCalled();
  });

  it('a nudge that throws never fails the star', async () => {
    const touch = jest.fn(() => {
      throw new Error('queue down');
    });
    jest.mocked(voting.setStar).mockResolvedValue('set');
    await expect(makeService(touch).setStar(1, 7, 2)).resolves.toEqual({});
  });
});

describe('LineupStarService.setStar — blocked accounts (ROK-2306)', () => {
  it('a banned/deactivated voter → 403 ACCOUNT_BLOCKED before any read or write', async () => {
    jest
      .mocked(assertAccountActive)
      .mockRejectedValueOnce(accountBlockedError());
    await expect(
      makeService(jest.fn()).setStar(1, 7, 2, 'member'),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'ACCOUNT_BLOCKED' },
    });
    expect(assertAccountActive).toHaveBeenCalledWith(DB, 2);
    expect(query.findLineupById).not.toHaveBeenCalled();
    expect(voting.setStar).not.toHaveBeenCalled();
  });
});

describe('LineupStarService.setStar — quorum auto-advance (ROK-2404)', () => {
  it('a star that inserts the implicit approval re-checks auto-advance', async () => {
    jest.mocked(voting.setStar).mockResolvedValue('set');
    await makeService(jest.fn()).setStar(1, 7, 2);
    expect(autoAdvance.maybeAutoAdvance).toHaveBeenCalledWith(ADVANCE_DEPS, 1);
    const written = jest.mocked(voting.setStar).mock.invocationCallOrder[0];
    const advanced = jest.mocked(autoAdvance.maybeAutoAdvance).mock
      .invocationCallOrder[0];
    expect(advanced).toBeGreaterThan(written ?? Infinity);
  });

  it('clearing a star adds no vote and does not re-check auto-advance', async () => {
    jest.mocked(voting.setStar).mockResolvedValue('cleared');
    await makeService(jest.fn()).setStar(1, null, 2);
    expect(autoAdvance.maybeAutoAdvance).not.toHaveBeenCalled();
  });
});
