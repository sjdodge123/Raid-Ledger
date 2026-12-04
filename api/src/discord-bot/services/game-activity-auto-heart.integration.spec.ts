/**
 * ROK-2396 — autoHeartCheck reads month rollups — real database.
 *
 * The Discord playtime total used to be a GROUP BY over every closed session;
 * it now sums `game_activity_rollups` rows with period = 'month'. Asserts:
 *  - after the 0328 backfill the hearts equal the frozen legacy session-sum
 *    oracle minus opted-out, suppressed and already-hearted pairs;
 *  - the read is the rollups, not the sessions (sessions with no rollups give
 *    no hearts; month rollups with no sessions do);
 *  - demo-style day/week rollups never heart (decision D1);
 *  - a later rollup run plus a second check changes nothing;
 *  - a session closed within the last day, with no rollup yet, is rolled up
 *    by the cron's own order (aggregateRollups, then autoHeartCheck) and
 *    hearted; one a second short of the threshold is rolled up, not hearted.
 *
 * Fixed absolute dates for `seedPairs`; the recent-session cases use
 * timestamps relative to now (ISO / UTC, so tz-independent).
 */
import { Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import * as schema from '../../drizzle/schema';
import { autoHeartCheck } from './game-activity-heart.helpers';
import { aggregateRollups } from './game-activity-rollup.helpers';
import {
  insertGame,
  insertSession,
  insertUser,
  runBackfill,
} from './game-activity-rollup-backfill.integration.spec-helpers';

const H = 3600;
const logger = new Logger('auto-heart-rollup-spec');

let testApp: TestApp;
const ids = { u1: 0, u2: 0, u3: 0, g1: 0, g2: 0, g3: 0, g4: 0 };

function session(
  userId: number,
  gameId: number | null,
  iso: string,
  seconds: number,
  open = false,
): Promise<void> {
  return insertSession(testApp.db, userId, gameId, iso, seconds, open);
}

/**
 * A u1/g1: 6h, Jan 4h + Feb 2h (no single month reaches 5h), one session
 *   spanning 01-31 -> 02-01 that lands in January.
 * B u1/g2: 17 999 s (one second short).   C u2/g1: 10h still open.
 * D u2/no game: 10h.                       E u2/g3: 6h in April.
 * F u2/g4: 6h but suppressed.              G u3/g1: 6h, u3 opted out.
 * H u1/g4: 6h, already hearted manually.
 */
async function seedPairs(): Promise<void> {
  const { u1, u2, u3, g1, g2, g3, g4 } = ids;
  await session(u1, g1, '2026-01-30T10:00:00Z', 2 * H);
  await session(u1, g1, '2026-01-31T23:00:00Z', 2 * H);
  await session(u1, g1, '2026-02-02T10:00:00Z', 2 * H);
  await session(u1, g2, '2026-03-10T10:00:00Z', 17_999);
  await session(u2, g1, '2026-03-01T10:00:00Z', 10 * H, true);
  await session(u2, null, '2026-03-02T10:00:00Z', 10 * H);
  await session(u2, g3, '2026-04-14T20:00:00Z', 3 * H);
  await session(u2, g3, '2026-04-15T08:00:00Z', 3 * H);
  await session(u2, g4, '2026-05-04T10:00:00Z', 6 * H);
  await session(u3, g1, '2026-05-05T10:00:00Z', 6 * H);
  await session(u1, g4, '2026-05-06T10:00:00Z', 6 * H);
}

async function seedExclusions(): Promise<void> {
  const db = testApp.db;
  await db
    .insert(schema.gameInterestSuppressions)
    .values({ userId: ids.u2, gameId: ids.g4 });
  await db
    .insert(schema.userPreferences)
    .values({ userId: ids.u3, key: 'autoHeartGames', value: false });
  await db
    .insert(schema.gameInterests)
    .values({ userId: ids.u1, gameId: ids.g4, source: 'manual' });
}

function tag(userId: number, gameId: number): string {
  const name = (id: number, kind: 'u' | 'g'): string => {
    const hit = Object.entries(ids).find(
      ([k, v]) => k.startsWith(kind) && v === id,
    );
    return hit ? hit[0] : `${kind}?${id}`;
  };
  return `${name(userId, 'u')}/${name(gameId, 'g')}`;
}

/** The pre-ROK-2396 read (origin/main findHeartCandidates), frozen as SQL. */
async function legacyOracle(): Promise<string[]> {
  const rows = await testApp.db.execute<{ user_id: number; game_id: number }>(
    sql`SELECT user_id, game_id FROM game_activity_sessions
        WHERE game_id IS NOT NULL AND ended_at IS NOT NULL
          AND user_id IN (${ids.u1}, ${ids.u2}, ${ids.u3})
        GROUP BY user_id, game_id
        HAVING SUM(duration_seconds) >= 18000`,
  );
  return rows.map((r) => tag(r.user_id, r.game_id)).sort();
}

async function discordHearts(): Promise<string[]> {
  const rows = await testApp.db
    .select()
    .from(schema.gameInterests)
    .where(
      and(
        eq(schema.gameInterests.source, 'discord'),
        inArray(schema.gameInterests.userId, [ids.u1, ids.u2, ids.u3]),
      ),
    );
  return rows.map((r) => tag(r.userId, r.gameId)).sort();
}

/** Start a closed session `hoursAgo` before now, lasting `seconds`. */
function recentSession(
  userId: number,
  gameId: number,
  hoursAgo: number,
  seconds: number,
): Promise<void> {
  const start = new Date(Date.now() - hoursAgo * H * 1000).toISOString();
  return session(userId, gameId, start, seconds);
}

/** Month rollup totals for one pair (the bucket the heart read sums). */
async function monthTotals(userId: number, gameId: number): Promise<number[]> {
  const rows = await testApp.db
    .select({ total: schema.gameActivityRollups.totalSeconds })
    .from(schema.gameActivityRollups)
    .where(
      and(
        eq(schema.gameActivityRollups.userId, userId),
        eq(schema.gameActivityRollups.gameId, gameId),
        eq(schema.gameActivityRollups.period, 'month'),
      ),
    );
  return rows.map((r) => r.total);
}

/** What the daily cron does, in its order (GameActivityService.dailyRollup). */
async function runDailyCron(): Promise<void> {
  await aggregateRollups(testApp.db, logger);
  await autoHeartCheck(testApp.db, logger);
}

async function rollup(
  userId: number,
  gameId: number,
  period: string,
  periodStart: string,
  totalSeconds: number,
): Promise<void> {
  await testApp.db
    .insert(schema.gameActivityRollups)
    .values({ userId, gameId, period, periodStart, totalSeconds });
}

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  for (const u of ['u1', 'u2', 'u3'] as const) {
    ids[u] = await insertUser(testApp.db, u);
  }
  for (const g of ['g1', 'g2', 'g3', 'g4'] as const) {
    ids[g] = await insertGame(testApp.db, g);
  }
  await seedPairs();
  await seedExclusions();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

// No afterAll truncate: the shared integration setup closes the pool.

describe('ROK-2396 autoHeartCheck — month rollup read', () => {
  it('after the backfill, hearts what the legacy session sum would, minus exclusions', async () => {
    expect(await legacyOracle()).toEqual(
      ['u1/g1', 'u1/g4', 'u2/g3', 'u2/g4', 'u3/g1'].sort(),
    );

    await runBackfill(testApp.db);
    await autoHeartCheck(testApp.db, logger);

    // u1/g4 already manual, u2/g4 suppressed, u3/g1 opted out.
    expect(await discordHearts()).toEqual(['u1/g1', 'u2/g3']);
  });

  it('reads the rollups, not the sessions', async () => {
    await autoHeartCheck(testApp.db, logger);
    expect(await discordHearts()).toEqual([]);

    // Month rollups with no sessions behind them: 3h + 2h for u1/g2.
    await rollup(ids.u1, ids.g2, 'month', '2025-10-01', 3 * H);
    await rollup(ids.u1, ids.g2, 'month', '2025-11-01', 2 * H);
    await autoHeartCheck(testApp.db, logger);
    expect(await discordHearts()).toEqual(['u1/g2']);
  });

  it('never hearts from demo-style day/week rollups (D1)', async () => {
    await rollup(ids.u1, ids.g3, 'day', '2025-12-01', 10 * H);
    await rollup(ids.u1, ids.g3, 'week', '2025-12-01', 10 * H);
    await autoHeartCheck(testApp.db, logger);
    expect(await discordHearts()).toEqual([]);
  });

  it('a later rollup run and a second check change nothing', async () => {
    await runBackfill(testApp.db);
    await autoHeartCheck(testApp.db, logger);
    const first = await discordHearts();
    expect(first).toEqual(['u1/g1', 'u2/g3']);

    await aggregateRollups(testApp.db, logger);
    await autoHeartCheck(testApp.db, logger);

    expect(await discordHearts()).toEqual(first);
  });

  it('a session closed in the last day is rolled up and hearted by the daily cron, no backfill', async () => {
    // u1/g3 is unused by seedPairs: 6h, started 7h ago, closed 1h ago.
    await recentSession(ids.u1, ids.g3, 7, 6 * H);
    await autoHeartCheck(testApp.db, logger);
    expect(await discordHearts()).toEqual([]);

    await runDailyCron();

    expect(await monthTotals(ids.u1, ids.g3)).toEqual([6 * H]);
    expect(await discordHearts()).toEqual(['u1/g3']);
  });

  it('a recent session one second short is rolled up but not hearted', async () => {
    // u2/g2 is unused by seedPairs: 17 999 s, closed about 2h ago.
    await recentSession(ids.u2, ids.g2, 7, 17_999);

    await runDailyCron();

    expect(await monthTotals(ids.u2, ids.g2)).toEqual([17_999]);
    expect(await discordHearts()).toEqual([]);
  });
});
