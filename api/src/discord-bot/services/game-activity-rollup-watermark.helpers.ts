import type { Logger } from '@nestjs/common';
import { eq, max, min, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import * as tables from '../../drizzle/schema';

/**
 * Missed-cron repair for the daily rollup (ROK-2437, ROK-2396 spec L3).
 *
 * The daily job only re-aggregates buckets dirtied by sessions closed in the
 * last {@link LOOKBACK_HOURS}. If the job does not complete for longer than
 * that, the sessions closed in between would never reach a rollup — and since
 * ROK-2396 they would never count toward auto-hearts either. The job's own
 * execution history is the watermark: the cutoff widens back to the start of
 * the last completed run (minus {@link WATERMARK_SLACK_MS}), so the next run
 * catches up. The recompute is idempotent, so a wider cutoff is always safe.
 */

/** `@Cron` name of the daily rollup, as `cron_jobs.name` records it. */
export const DAILY_ROLLUP_JOB_NAME = 'GameActivityService_dailyRollup';

/** How far back the normal run looks for sessions that dirty a bucket. */
export const LOOKBACK_HOURS = 48;

/** Overlap behind the watermark, for sessions closing while a run started. */
const WATERMARK_SLACK_MS = 60 * 60 * 1000;

/** Width of one catch-up batch: each batch is its own short statement set. */
export const CATCH_UP_CHUNK_MS = 7 * 24 * 60 * 60 * 1000;

/** Execution-history facts the watermark is derived from. */
export interface RollupRunHistory {
  /** Start of the most recent `completed` execution, if any is kept. */
  lastCompletedAt: Date | null;
  /** Start of the oldest kept execution of any status, if any. */
  oldestRecordedAt: Date | null;
}

/** Start of the normal lookback window. */
export function lookbackStart(now: Date = new Date()): Date {
  return new Date(now.getTime() - LOOKBACK_HOURS * 60 * 60 * 1000);
}

/**
 * Pick the rollup cutoff: the earlier of the normal lookback and the
 * watermark. History is pruned to 50 rows per job, so when no completed run
 * survives but other runs do, the last success predates the oldest kept row
 * and that row is used instead — best effort: a gap before the oldest kept
 * run cannot be recovered from history ({@link prunedAnchorWarning}). With no
 * history at all (fresh install) the normal lookback applies.
 */
export function pickRollupSince(
  lookback: Date,
  history: RollupRunHistory,
): Date {
  const anchor = history.lastCompletedAt ?? history.oldestRecordedAt;
  if (!anchor) return lookback;
  const watermark = new Date(anchor.getTime() - WATERMARK_SLACK_MS);
  return watermark < lookback ? watermark : lookback;
}

/**
 * Split `[since, now)` into consecutive batches of at most
 * {@link CATCH_UP_CHUNK_MS}. The last batch is open-ended (`until: null`) so a
 * session closing during the run is never skipped. A normal 48 h run is one
 * open-ended batch, exactly as before.
 */
export function catchUpWindows(
  since: Date,
  now: Date = new Date(),
): Array<{ from: Date; until: Date | null }> {
  const windows: Array<{ from: Date; until: Date | null }> = [];
  let from = since;
  while (now.getTime() - from.getTime() > CATCH_UP_CHUNK_MS) {
    const until = new Date(from.getTime() + CATCH_UP_CHUNK_MS);
    windows.push({ from, until });
    from = until;
  }
  windows.push({ from, until: null });
  return windows;
}

/** Read the daily rollup's kept execution history. */
export async function fetchRollupRunHistory(
  db: PostgresJsDatabase<typeof schema>,
): Promise<RollupRunHistory> {
  const ex = tables.cronJobExecutions;
  const [row] = await db
    .select({
      lastCompletedAt: max(
        sql`CASE WHEN ${ex.status} = 'completed' THEN ${ex.startedAt} END`,
      ).mapWith(ex.startedAt),
      oldestRecordedAt: min(ex.startedAt),
    })
    .from(ex)
    .innerJoin(tables.cronJobs, eq(tables.cronJobs.id, ex.cronJobId))
    .where(eq(tables.cronJobs.name, DAILY_ROLLUP_JOB_NAME));
  return {
    lastCompletedAt: row?.lastCompletedAt ?? null,
    oldestRecordedAt: row?.oldestRecordedAt ?? null,
  };
}

/**
 * Warning for the pruning fallback: no `completed` run is kept, so the cutoff
 * anchors on the oldest kept run, and sessions closed between the real last
 * success and that run stay out of the rollups. Null when it does not apply.
 */
export function prunedAnchorWarning(history: RollupRunHistory): string | null {
  const anchor = history.oldestRecordedAt;
  if (history.lastCompletedAt || !anchor) return null;
  return (
    'Daily rollup: no completed run is left in the kept execution history; ' +
    `catching up from the oldest kept run (${anchor.toISOString()}). ` +
    'Sessions closed before it may be missing from the rollups; re-run the ' +
    'rollup backfill SQL (migration 0328_game_activity_rollup_backfill) if so.'
  );
}

/**
 * Resolve the cutoff the daily run uses when no explicit `since` is given,
 * warning when the pruning fallback decides it.
 */
export async function resolveRollupSince(
  db: PostgresJsDatabase<typeof schema>,
  logger: Pick<Logger, 'warn'>,
  now: Date = new Date(),
): Promise<Date> {
  const history = await fetchRollupRunHistory(db);
  const warning = prunedAnchorWarning(history);
  if (warning) logger.warn(warning);
  return pickRollupSince(lookbackStart(now), history);
}
