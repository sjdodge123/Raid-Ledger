/**
 * ROK-2383 #45 — the bulk roster UPDATE is chunked at ROSTER_UPDATE_CHUNK rows
 * per statement. The integration spec pins column parity on a small roster;
 * this pins the chunk boundary without a database.
 */
import {
  createDrizzleMock,
  type MockDb,
} from '../../../common/testing/drizzle-mock';
import type { ForeverGuildMember } from '../blizzard-forever-guild.helpers';
import type { ExistingRosterRow } from './blizzard-roster-sync.helpers';
import {
  ROSTER_UPDATE_CHUNK,
  updateMatchedMembers,
  type MatchedRosterRow,
} from './blizzard-roster-sync.write';

function matchedRow(i: number): MatchedRosterRow {
  const row: ExistingRosterRow = {
    id: i + 1,
    guid: null,
    blizzardCharacterId: null,
    characterName: `Member${i}`,
    className: null,
    level: 1,
    rankIndex: 0,
    rankName: null,
    lastSeenAt: null,
  };
  const member: ForeverGuildMember = {
    name: `Member${i}`,
    level: 60,
    classId: null,
    rank: 1,
    blizzardId: null,
  };
  return { row, member };
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => matchedRow(i));

let db: MockDb;
beforeEach(() => {
  db = createDrizzleMock();
  db.execute.mockResolvedValue([]);
});

describe('updateMatchedMembers — chunking (ROK-2383 #45)', () => {
  it('sends no statement for an empty roster', async () => {
    await updateMatchedMembers(db as never, [], new Date());
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('sends one statement for exactly one full chunk', async () => {
    await updateMatchedMembers(
      db as never,
      rows(ROSTER_UPDATE_CHUNK),
      new Date(),
    );
    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it('splits one row past the chunk size into a second statement', async () => {
    await updateMatchedMembers(
      db as never,
      rows(ROSTER_UPDATE_CHUNK + 1),
      new Date(),
    );
    expect(db.execute).toHaveBeenCalledTimes(2);
  });
});
