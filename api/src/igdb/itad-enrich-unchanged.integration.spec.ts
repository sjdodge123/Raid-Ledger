/**
 * ROK-2383 #14 — ITAD enrichment must not rewrite a games row whose ITAD
 * columns already hold what the enrichment would write. The 6-hourly IGDB sync
 * used to UPDATE every Steam-linked row unconditionally (dead tuples + WAL for
 * nothing). Proof of "not rewritten": the row's `xmin` (the inserting
 * transaction of its live tuple version) is unchanged — any UPDATE makes a new
 * tuple version with a new xmin, while `SELECT … FOR UPDATE` does not.
 */
import { eq, sql } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { at, defined } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import type { ItadGame, ItadGameInfo } from '../itad/itad.constants';
import { enrichSyncedGamesWithItad } from './igdb-sync.helpers';

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

const ITAD_GAME: ItadGame = {
  id: 'itad-rok-2383-14',
  slug: 'rok-2383-14',
  title: 'ROK-2383 #14',
  type: 'game',
  mature: false,
  assets: { boxart: 'https://cdn.itad.com/rok-2383-14.jpg' },
};

const INFO: ItadGameInfo = {
  ...ITAD_GAME,
  tags: ['RPG', 'Co-op'],
  earlyAccess: true,
};

async function seedEnrichedGame(): Promise<number> {
  const [row] = await testApp.db
    .insert(schema.games)
    .values({
      name: 'ROK-2383 Itad Unchanged',
      slug: 'rok-2383-itad-unchanged',
      steamAppId: 238314,
      itadGameId: ITAD_GAME.id,
      itadBoxartUrl: ITAD_GAME.assets?.boxart ?? null,
      itadTags: ['RPG', 'Co-op'],
      earlyAccess: true,
    })
    .returning({ id: schema.games.id });
  return defined(row, 'seeded game').id;
}

async function readXmin(gameId: number): Promise<string> {
  const rows = await testApp.db.execute<{ xmin: string }>(
    sql`SELECT xmin::text AS xmin FROM games WHERE id = ${gameId}`,
  );
  return at(rows, 0).xmin;
}

function enrich(gameInfo: ItadGameInfo, changed: number[]): Promise<number> {
  return enrichSyncedGamesWithItad(
    testApp.db,
    () => Promise.resolve(ITAD_GAME),
    () => Promise.resolve(gameInfo),
    (id) => changed.push(id),
  );
}

describe('ITAD enrichment skips unchanged rows (ROK-2383 #14)', () => {
  it('does not rewrite, count or announce a row that already matches', async () => {
    const gameId = await seedEnrichedGame();
    const before = await readXmin(gameId);
    const changed: number[] = [];

    const enriched = await enrich(INFO, changed);

    expect(await readXmin(gameId)).toBe(before);
    expect(enriched).toBe(0);
    expect(changed).toEqual([]);
  });

  it('rewrites a row whose ITAD columns differ, and reports a tag change', async () => {
    const gameId = await seedEnrichedGame();
    const before = await readXmin(gameId);
    const changed: number[] = [];

    const enriched = await enrich(
      { ...INFO, tags: ['RPG', 'Co-op', 'Survival'] },
      changed,
    );

    expect(await readXmin(gameId)).not.toBe(before);
    expect(enriched).toBe(1);
    expect(changed).toEqual([gameId]);
    const [row] = await testApp.db
      .select({ itadTags: schema.games.itadTags })
      .from(schema.games)
      .where(eq(schema.games.id, gameId));
    expect(row?.itadTags).toEqual(['RPG', 'Co-op', 'Survival']);
  });
});
