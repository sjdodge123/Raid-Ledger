/**
 * ROK-2404 — `promoteMatch` re-checks `status = 'suggested'` in its UPDATE.
 * Both callers read the match first; a concurrent end/archive between that
 * read and the write used to be overwritten back into `scheduling`.
 *
 * The UPDATE is modelled as matching zero rows (`returning → []`), which is
 * what Postgres answers when the status predicate no longer holds.
 */
import { BadRequestException } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import {
  advanceMatch,
  executeBandwagonJoin,
} from './lineups-bandwagon.helpers';
import * as query from './lineups-query.helpers';
import * as matchQuery from './lineups-match-query.helpers';

jest.mock('./lineups-query.helpers');
jest.mock('./lineups-match-query.helpers');

const LINEUP_ID = 5;
const MATCH_ID = 11;

let mockDb: MockDb;
const db = () => mockDb as unknown as PostgresJsDatabase<typeof schema>;

beforeEach(() => {
  jest.clearAllMocks();
  mockDb = createDrizzleMock();
  jest.mocked(query.findLineupById).mockResolvedValue([
    {
      id: LINEUP_ID,
      status: 'decided',
      matchThreshold: 35,
      includeSchedulingPhase: true,
    },
  ] as never);
  // The stale read: the match still looks `suggested`.
  jest.mocked(matchQuery.findMatchById).mockResolvedValue([
    {
      id: MATCH_ID,
      lineupId: LINEUP_ID,
      status: 'suggested',
      voteCount: 2,
      votePercentage: '100',
    },
  ] as never);
  jest
    .mocked(matchQuery.findExistingMatchMember)
    .mockResolvedValue([] as never);
  jest
    .mocked(matchQuery.countMatchMembers)
    .mockResolvedValue([{ count: 2 }] as never);
});

describe('advanceMatch — lost race (ROK-2404)', () => {
  it('refuses with 400 when the match left `suggested` after the read', async () => {
    mockDb.returning.mockResolvedValue([]);

    await expect(advanceMatch(db(), LINEUP_ID, MATCH_ID)).rejects.toThrow(
      new BadRequestException('Match must be in suggested status'),
    );
  });

  it('promotes when the UPDATE still finds the match suggested', async () => {
    mockDb.returning.mockResolvedValue([{ id: MATCH_ID }]);

    await expect(advanceMatch(db(), LINEUP_ID, MATCH_ID)).resolves.toEqual({
      promoted: true,
    });
  });
});

describe('executeBandwagonJoin — lost race (ROK-2404)', () => {
  it('reports promoted: false when the UPDATE matched no suggested row', async () => {
    mockDb.returning.mockResolvedValue([]);

    const result = await executeBandwagonJoin(db(), LINEUP_ID, MATCH_ID, 3);

    expect(result).toEqual({
      matchId: MATCH_ID,
      promoted: false,
      newMemberCount: 2,
    });
  });

  it('reports promoted: true when the threshold promotion landed', async () => {
    mockDb.returning.mockResolvedValue([{ id: MATCH_ID }]);

    const result = await executeBandwagonJoin(db(), LINEUP_ID, MATCH_ID, 3);

    expect(result.promoted).toBe(true);
  });
});
