/**
 * ROK-2383 #45 — the chunked `UPDATE … FROM (VALUES …)` writes exactly what
 * the old row-at-a-time `.set(rosterUpdatePatch(...))` loop wrote, null and
 * omitted fields included. Each path runs in a rolled-back transaction over
 * the SAME seeded rows, then the two snapshots are compared. Fleet-only.
 */
import { asc, eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { truncateAllTables } from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import type { AddonImportTx } from '../addon-import/addon-import-apply.types';
import type { ForeverGuildMember } from '../blizzard-forever-guild.helpers';
import {
  rosterUpdatePatch,
  type ExistingRosterRow,
} from './blizzard-roster-sync.helpers';
import {
  type MatchedRosterRow,
  updateMatchedMembers,
} from './blizzard-roster-sync.write';

let testApp: TestApp;
const SEEN = new Date('2026-11-01T10:00:00.000Z');
const NOW = new Date('2026-11-29T12:34:56.789Z');

type Seed = Omit<ExistingRosterRow, 'id' | 'guid' | 'lastSeenAt'>;
type Case = { seed: Seed; member: ForeverGuildMember };

const CASES: Case[] = [
  // Omitted class + blizzard id keep the stored values; same rank keeps its name.
  {
    seed: {
      characterName: 'Keepa',
      className: 'Mage',
      blizzardCharacterId: 111,
      level: 50,
      rankIndex: 2,
      rankName: 'Officer',
    },
    member: {
      name: 'Keepa',
      level: 51,
      classId: null,
      rank: 2,
      blizzardId: null,
    },
  },
  // Nulls are filled; a rank change clears the name.
  {
    seed: {
      characterName: 'Fillo',
      className: null,
      blizzardCharacterId: null,
      level: 10,
      rankIndex: 3,
      rankName: 'Raider',
    },
    member: { name: 'Fillo', level: 12, classId: 1, rank: 4, blizzardId: 222 },
  },
  // Unknown class id is treated as omitted; a new blizzard id overwrites.
  {
    seed: {
      characterName: 'Swapz',
      className: 'Rogue',
      blizzardCharacterId: 333,
      level: 60,
      rankIndex: 1,
      rankName: 'Alt',
    },
    member: {
      name: 'Swapz',
      level: 60,
      classId: 999,
      rank: 1,
      blizzardId: 444,
    },
  },
  // Every stored field null.
  {
    seed: {
      characterName: 'Blank',
      className: null,
      blizzardCharacterId: null,
      level: null,
      rankIndex: null,
      rankName: null,
    },
    member: { name: 'Blank', level: 1, classId: 3, rank: 0, blizzardId: null },
  },
];

async function seedGuild(): Promise<{
  rows: MatchedRosterRow[];
  bystander: number;
}> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        region: 'us',
        name: 'Parity',
        nameKey: 'parity',
        source: 'addon_import',
      })
      .returning({ id: schema.guilds.id }),
    'guild',
  );
  const insert = (s: Seed, guid: string) =>
    testApp.db
      .insert(schema.guildMembers)
      .values({
        guildId: g.id,
        guid,
        characterName: s.characterName,
        class: s.className,
        blizzardCharacterId: s.blizzardCharacterId,
        level: s.level,
        rankIndex: s.rankIndex,
        rankName: s.rankName,
        source: 'addon_import',
        lastSeenAt: SEEN,
      })
      .returning({ id: schema.guildMembers.id });
  const rows: MatchedRosterRow[] = [];
  for (const [i, c] of CASES.entries()) {
    const [r] = nonEmpty(await insert(c.seed, `Player-1-${i}`), `member ${i}`);
    rows.push({
      row: { ...c.seed, id: r.id, guid: `Player-1-${i}`, lastSeenAt: SEEN },
      member: c.member,
    });
  }
  const seed = {
    characterName: 'Bystander',
    className: 'Priest',
    blizzardCharacterId: 999,
    level: 40,
    rankIndex: 5,
    rankName: 'Social',
  };
  const [b] = nonEmpty(await insert(seed, 'Player-1-by'), 'bystander');
  return { rows, bystander: b.id };
}

function snapshot(tx: AddonImportTx, ids: number[]) {
  const m = schema.guildMembers;
  return tx
    .select({
      id: m.id,
      guid: m.guid,
      characterName: m.characterName,
      source: m.source,
      level: m.level,
      class: m.class,
      rankIndex: m.rankIndex,
      rankName: m.rankName,
      blizzardCharacterId: m.blizzardCharacterId,
      lastSeenAt: m.lastSeenAt,
      updatedAt: m.updatedAt,
      blizzardSeenAt: m.blizzardSeenAt,
    })
    .from(m)
    .where(inArray(m.id, ids))
    .orderBy(asc(m.id));
}

/** Run `write` in a transaction, snapshot, then roll it back. */
async function writeAndRollBack(
  ids: number[],
  write: (tx: AddonImportTx) => Promise<void>,
) {
  let snap: Awaited<ReturnType<typeof snapshot>> = [];
  const rollback = new Error('rollback');
  await testApp.db
    .transaction(async (tx) => {
      await write(tx);
      snap = await snapshot(tx, ids);
      throw rollback;
    })
    .catch((e: unknown) => {
      if (e !== rollback) throw e;
    });
  return snap;
}

async function oldLoop(tx: AddonImportTx, rows: MatchedRosterRow[]) {
  for (const { row, member } of rows) {
    await tx
      .update(schema.guildMembers)
      .set({ ...rosterUpdatePatch(row, member, NOW), blizzardSeenAt: NOW })
      .where(eq(schema.guildMembers.id, row.id));
  }
}

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

describe('updateMatchedMembers — parity with the per-row UPDATE (ROK-2383 #45)', () => {
  it('writes the same columns as the old loop, nulls and omitted fields included', async () => {
    const { rows, bystander } = await seedGuild();
    const ids = [...rows.map((r) => r.row.id), bystander];

    const before = await writeAndRollBack(ids, () => Promise.resolve());
    const legacy = await writeAndRollBack(ids, (tx) => oldLoop(tx, rows));
    const bulk = await writeAndRollBack(ids, (tx) =>
      updateMatchedMembers(tx, rows, NOW),
    );

    expect(bulk).toEqual(legacy);
    expect(bulk.at(-1)).toEqual(before.at(-1)); // the unmatched row is untouched
    expect(
      bulk.slice(0, 4).map((r) => [r.class, r.blizzardCharacterId, r.rankName]),
    ).toEqual([
      ['Mage', 111, 'Officer'],
      ['Warrior', 222, null],
      ['Rogue', 444, 'Alt'],
      ['Hunter', null, null],
    ]);
    for (const r of bulk.slice(0, 4)) {
      expect(r.lastSeenAt?.toISOString()).toBe(NOW.toISOString());
      expect(r.updatedAt?.toISOString()).toBe(NOW.toISOString());
      expect(r.blizzardSeenAt?.toISOString()).toBe(NOW.toISOString());
    }
  });
});
