import { and, isNotNull, gte, min, sql, type SQL } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import * as tables from '../../drizzle/schema';
import type { Logger } from '@nestjs/common';
import {
  catchUpWindows,
  resolveRollupSince,
} from './game-activity-rollup-watermark.helpers';

/** A session only feeds a rollup once it is closed, matched and timed. */
const COUNTABLE = sql`s.ended_at IS NOT NULL
  AND s.game_id IS NOT NULL
  AND s.duration_seconds IS NOT NULL`;

/** Rollup buckets maintained by the daily cron. */
const PERIODS = ['day', 'week', 'month'] as const;

type Period = (typeof PERIODS)[number];

/** One recompute window: sessions closed in `[from, until)`. */
type RollupWindow = ReturnType<typeof catchUpWindows>[number];

/**
 * Aggregate closed sessions into day/week/month rollup rows.
 *
 * The lookback window only decides WHICH buckets are dirty; each dirty bucket
 * is then recomputed from every session it contains (ROK-1465). Recomputing
 * the whole bucket is what makes the write idempotent — the previous
 * implementation summed just the lookback window and hard-`SET` that total, so
 * any bucket wider than the window (`week`, `month`) silently dropped every
 * contribution that had closed before it. A month row written on the 20th kept
 * only the 19th–20th.
 *
 * Bucket boundaries are derived with `date_trunc` on the DB side so they match
 * the read path (`buildActivityConditions` in `igdb-activity.helpers.ts`)
 * exactly, instead of the Node process's local calendar.
 *
 * When `since` is omitted (the cron), the cutoff is the earlier of the 48 h
 * lookback and the last completed run's watermark (ROK-2437), so a run after
 * an outage catches up. A long catch-up runs in 7-day batches of short
 * autocommitted statements — no long transaction — starting at the earliest
 * dirty session, so an old watermark never yields empty batches.
 *
 * @param onGamesChanged - ROK-1082: fired once with the unique gameIds touched
 *                        by this rollup so the caller can enqueue one
 *                        taste-vector recompute per game (not per rollup row).
 * @param since - Explicit cutoff (tests, backfill parity): one open-ended
 *                window, the same three statements as before ROK-2437, even
 *                for an all-history `new Date(0)`. Never batched.
 */
export async function aggregateRollups(
  db: PostgresJsDatabase<typeof schema>,
  logger: Logger,
  onGamesChanged?: (gameIds: number[]) => void,
  since?: Date,
): Promise<void> {
  const cutoff = since ?? new Date(Date.now() - 48 * 3600 * 1000);
  void resolveRollupSince;
  const gameIds = await fetchDirtyGameIds(db, cutoff);
  if (gameIds.length === 0) return;

  const windows: RollupWindow[] = since
    ? [{ from: since, until: null }]
    : catchUpWindows(await fetchEarliestDirtyEnd(db, cutoff));
  let rowCount = 0;
  for (const { from, until } of windows) {
    for (const period of PERIODS) {
      rowCount += await recomputePeriod(db, period, from, until);
    }
  }

  logger.log(
    `Recomputed ${rowCount} rollup row(s) across ${gameIds.length} game(s)` +
      (windows.length > 1 ? ` in ${windows.length} catch-up batch(es)` : ''),
  );

  if (onGamesChanged) onGamesChanged(gameIds);
}

/** Only closed, game-matched, timed sessions ever feed a rollup. */
function countableSession(since?: Date) {
  return and(
    isNotNull(tables.gameActivitySessions.endedAt),
    isNotNull(tables.gameActivitySessions.gameId),
    isNotNull(tables.gameActivitySessions.durationSeconds),
    ...(since ? [gte(tables.gameActivitySessions.endedAt, since)] : []),
  );
}

/** Games with a session closed inside the lookback window. */
async function fetchDirtyGameIds(
  db: PostgresJsDatabase<typeof schema>,
  since: Date,
): Promise<number[]> {
  const rows = await db
    .selectDistinct({ gameId: tables.gameActivitySessions.gameId })
    .from(tables.gameActivitySessions)
    .where(countableSession(since));

  return rows
    .map((r) => r.gameId)
    .filter((id): id is number => typeof id === 'number');
}

/**
 * End of the earliest countable session closed at or after `since` (the
 * `ended_at` index serves it). Catch-up batching starts there; no earlier
 * session can dirty a bucket. Falls back to `since` when none is found.
 */
async function fetchEarliestDirtyEnd(
  db: PostgresJsDatabase<typeof schema>,
  since: Date,
): Promise<Date> {
  const [row] = await db
    .select({ earliest: min(tables.gameActivitySessions.endedAt) })
    .from(tables.gameActivitySessions)
    .where(countableSession(since));
  return row?.earliest ?? since;
}

/**
 * Sessions closed in `[since, until)`; `until` null = open-ended.
 *
 * The bounds are stringified because raw `sql` params bypass the Drizzle
 * column codec that would otherwise serialize a Date. `started_at`/`ended_at`
 * are `timestamp without time zone` holding UTC wall-clock (Drizzle writes
 * `toISOString()`), so an ISO string compares against them directly.
 */
function closedIn(since: Date, until: Date | null): SQL {
  const upper = until ? sql` AND s.ended_at < ${until.toISOString()}` : sql``;
  return sql`s.ended_at >= ${since.toISOString()}${upper}`;
}

/**
 * Recompute every `period` bucket touched by a session closed in
 * `[since, until)` (`until` null = open-ended).
 *
 * The CTE names the dirty buckets; the INSERT then re-sums each one from the
 * full session history, so the hard `SET` on conflict is a true recompute and
 * re-running the cron never double-counts.
 */
async function recomputePeriod(
  db: PostgresJsDatabase<typeof schema>,
  period: Period,
  since: Date,
  until: Date | null,
): Promise<number> {
  const bucket = sql`date_trunc(${period}::text, s.started_at)::date`;

  const rows = await db.execute(sql`
    WITH dirty AS (
      SELECT DISTINCT s.user_id, s.game_id, ${bucket} AS period_start
      FROM game_activity_sessions s
      WHERE ${COUNTABLE} AND ${closedIn(since, until)}
    )
    INSERT INTO game_activity_rollups
      (user_id, game_id, period, period_start, total_seconds)
    SELECT s.user_id, s.game_id, ${period}::varchar, d.period_start,
           SUM(s.duration_seconds)::int
    FROM game_activity_sessions s
    JOIN dirty d
      ON d.user_id = s.user_id
     AND d.game_id = s.game_id
     AND d.period_start = ${bucket}
    WHERE ${COUNTABLE}
    GROUP BY s.user_id, s.game_id, d.period_start
    ON CONFLICT (user_id, game_id, period, period_start)
    DO UPDATE SET total_seconds = EXCLUDED.total_seconds
    RETURNING user_id
  `);

  return rows.length;
}
