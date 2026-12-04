/**
 * ROK-2396 migration 0328 — real database.
 *
 * The backfill recomputes every day/week/month rollup bucket from the full
 * session history so the month rollups can stand in for the session sum that
 * autoHeartCheck used to scan. Runs the migration's own text (spec and
 * migration share one file) and asserts:
 *  - parity with the daily rollup job itself (`aggregateRollups` over all
 *    history is the oracle), plus pinned literal buckets — a session spanning
 *    a month boundary lands wholly in its start bucket;
 *  - open sessions and sessions with no game produce no rows;
 *  - stale pre-ROK-1465 rows are corrected, demo rows with no sessions are
 *    left alone (upsert-only);
 *  - the session TimeZone does not move a bucket;
 *  - a second run writes nothing (same rows, same xmin).
 *
 * Dates are fixed absolute values. 2026-01-26, 2026-02-02, 2026-03-09 and
 * 2026-04-13 are Mondays (date_trunc('week') starts weeks on Monday).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { inArray, sql } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';
import { aggregateRollups } from './game-activity-rollup.helpers';

const MIGRATION = join(
  __dirname,
  '../../drizzle/migrations/0328_game_activity_rollup_backfill.sql',
);
const BACKFILL = readFileSync(MIGRATION, 'utf8');

const H = 3600;
const logger = new Logger('rollup-backfill-spec');

let testApp: TestApp;
/** Fixture ids by tag, so row labels are stable across runs. */
const ids = { u1: 0, u2: 0, g1: 0, g2: 0, g3: 0 };

async function insertUser(tag: string): Promise<number> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `d:2396-${tag}`, username: `u2396-${tag}` })
      .returning({ id: schema.users.id }),
    tag,
  );
  return u.id;
}

async function insertGame(tag: string): Promise<number> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({ name: `ROK-2396 ${tag}`, slug: `rok-2396-${tag}` })
      .returning({ id: schema.games.id }),
    tag,
  );
  return g.id;
}

/** A closed session, or an open one (no end, no duration) when `open`. */
async function session(
  userId: number,
  gameId: number | null,
  iso: string,
  seconds: number,
  open = false,
): Promise<void> {
  const startedAt = new Date(iso);
  await testApp.db.insert(schema.gameActivitySessions).values({
    userId,
    gameId,
    discordActivityName: 'rok-2396 activity',
    startedAt,
    endedAt: open ? null : new Date(startedAt.getTime() + seconds * 1000),
    durationSeconds: open ? null : seconds,
  });
}

/**
 * Pair A (u1/g1): ~6h over three days, one session 2026-01-31 23:00 -> 02-01
 *   02:00 that must stay wholly in the January buckets.
 * Pair B (u1/g2): 17 999 s, one closed session.
 * Pair C (u2/g1): a 10h session still open.
 * Pair D (u2, game NULL): a closed 10h unmatched session.
 * Pair E (u2/g3): 6h closed across two days.
 */
async function seedSessions(): Promise<void> {
  const { u1, u2, g1, g2, g3 } = ids;
  await session(u1, g1, '2026-01-30T10:00:00Z', 2 * H);
  await session(u1, g1, '2026-01-31T23:00:00Z', 3 * H);
  await session(u1, g1, '2026-02-02T10:00:00Z', H);
  await session(u1, g2, '2026-03-10T10:00:00Z', 17_999);
  await session(u2, g1, '2026-03-01T10:00:00Z', 10 * H, true);
  await session(u2, null, '2026-03-02T10:00:00Z', 10 * H);
  await session(u2, g3, '2026-04-14T20:00:00Z', 3 * H);
  await session(u2, g3, '2026-04-15T08:00:00Z', 3 * H);
}

type RollupRow = typeof schema.gameActivityRollups.$inferInsert;

/** Demo-style rows: no backing sessions (demo-data-install-taste.helpers). */
function demoRows(): RollupRow[] {
  return (['day', 'week'] as const).map((period) => ({
    userId: ids.u1,
    gameId: ids.g3,
    period,
    periodStart: '2025-12-01',
    totalSeconds: 4000,
  }));
}

/** Pre-ROK-1465 rows for E, summed from a 48h window and never recomputed. */
function staleRows(): RollupRow[] {
  const row = (period: string, periodStart: string, totalSeconds: number) => ({
    userId: ids.u2,
    gameId: ids.g3,
    period,
    periodStart,
    totalSeconds,
  });
  return [
    row('day', '2026-04-15', 60),
    row('week', '2026-04-13', 3 * H),
    row('month', '2026-04-01', 60),
  ];
}

async function seedStaleAndDemo(): Promise<void> {
  await testApp.db
    .insert(schema.gameActivityRollups)
    .values([...staleRows(), ...demoRows()]);
}

/** "u1/g1 month 2026-01-01 = 18000" — labels by fixture tag. */
function tagOf(id: number, kind: 'u' | 'g'): string {
  const hit = Object.entries(ids).find(
    ([tag, value]) => tag.startsWith(kind) && value === id,
  );
  return hit ? hit[0] : `${kind}?${id}`;
}

async function rollups(): Promise<string[]> {
  const rows = await testApp.db
    .select()
    .from(schema.gameActivityRollups)
    .where(inArray(schema.gameActivityRollups.userId, [ids.u1, ids.u2]));
  return rows
    .map(
      (r) =>
        `${tagOf(r.userId, 'u')}/${tagOf(r.gameId, 'g')} ${r.period} ` +
        `${r.periodStart} = ${r.totalSeconds}`,
    )
    .sort();
}

/** Row key -> xmin: an unchanged xmin proves the upsert wrote nothing. */
async function xmins(): Promise<Record<string, string>> {
  const rows = await testApp.db.execute<{ k: string; xmin: string }>(sql`
    SELECT user_id || '/' || game_id || ' ' || period || ' ' || period_start AS k,
           xmin::text AS xmin
    FROM game_activity_rollups
    WHERE user_id IN (${ids.u1}, ${ids.u2})`);
  return Object.fromEntries(rows.map((r) => [r.k, r.xmin]));
}

async function runMigration(): Promise<void> {
  await testApp.db.execute(sql.raw(BACKFILL));
}

const DEMO = ['u1/g3 day 2025-12-01 = 4000', 'u1/g3 week 2025-12-01 = 4000'];

/** What the backfill must leave behind for the seeded sessions. */
const EXPECTED = [
  // A: the 01-31 23:00 session (3h) stays in January's day/week/month.
  `u1/g1 day 2026-01-30 = ${2 * H}`,
  `u1/g1 day 2026-01-31 = ${3 * H}`,
  `u1/g1 day 2026-02-02 = ${H}`,
  `u1/g1 week 2026-01-26 = ${5 * H}`,
  `u1/g1 week 2026-02-02 = ${H}`,
  `u1/g1 month 2026-01-01 = ${5 * H}`,
  `u1/g1 month 2026-02-01 = ${H}`,
  // B: rolled up like any other pair (the threshold is the reader's concern).
  'u1/g2 day 2026-03-10 = 17999',
  'u1/g2 week 2026-03-09 = 17999',
  'u1/g2 month 2026-03-01 = 17999',
  // C (open) and D (no game): no rows at all.
  // E: the stale 60 s / 3h rows are corrected to the session sums.
  `u2/g3 day 2026-04-14 = ${3 * H}`,
  `u2/g3 day 2026-04-15 = ${3 * H}`,
  `u2/g3 week 2026-04-13 = ${6 * H}`,
  `u2/g3 month 2026-04-01 = ${6 * H}`,
  ...DEMO,
].sort();

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  ids.u1 = await insertUser('u1');
  ids.u2 = await insertUser('u2');
  ids.g1 = await insertGame('g1');
  ids.g2 = await insertGame('g2');
  ids.g3 = await insertGame('g3');
  await seedSessions();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

// No afterAll truncate: the shared integration setup closes the pool.

describe('ROK-2396 0328 — rollup backfill', () => {
  it('is one statement (no breakpoints for the migrator to split)', () => {
    expect(BACKFILL).not.toContain('--> statement-breakpoint');
    expect(BACKFILL).toMatch(/INSERT INTO game_activity_rollups/);
  });

  it('produces exactly what the daily rollup job produces over all history', async () => {
    await aggregateRollups(testApp.db, logger, undefined, new Date(0));
    const job = await rollups();
    expect(job.length).toBeGreaterThan(0);

    await testApp.db.delete(schema.gameActivityRollups);
    await seedStaleAndDemo();
    await runMigration();

    expect(await rollups()).toEqual([...job, ...DEMO].sort());
  });

  it('buckets by started_at, skips open/unmatched sessions, fixes stale rows, keeps demo rows', async () => {
    await seedStaleAndDemo();
    await runMigration();
    expect(await rollups()).toEqual(EXPECTED);
  });

  it('does not depend on the session TimeZone', async () => {
    await seedStaleAndDemo();
    await testApp.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`);
      await tx.execute(sql.raw(BACKFILL));
    });
    expect(await rollups()).toEqual(EXPECTED);
  });

  it('a second run is a no-op: same rows and no row rewritten', async () => {
    await seedStaleAndDemo();
    await runMigration();
    const rows = await rollups();
    const before = await xmins();
    expect(Object.keys(before)).toHaveLength(EXPECTED.length);

    await runMigration();

    expect(await rollups()).toEqual(rows);
    expect(await xmins()).toEqual(before);
  });
});
