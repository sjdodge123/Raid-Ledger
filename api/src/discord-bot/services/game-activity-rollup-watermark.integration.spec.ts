/**
 * Missed-cron repair for the daily rollup (ROK-2437, ROK-2396 spec L3).
 *
 * The cron only re-aggregates sessions closed in the last 48 h. These tests
 * seed the job's execution history in `cron_job_executions` and check that a
 * run with no explicit `since` (what the cron does) catches up from the last
 * completed run, writes correct day/week/month buckets, changes nothing when
 * re-run, and keeps the 48 h window after a normal day.
 *
 * `cron_jobs`/`cron_job_executions` are NOT truncated between specs (seeded at
 * boot), so every test clears this job's executions before and after itself —
 * a leftover watermark would widen other specs' rollup windows.
 */
import { Logger } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import * as schema from '../../drizzle/schema';
import { aggregateRollups } from './game-activity-rollup.helpers';
import { DAILY_ROLLUP_JOB_NAME } from './game-activity-rollup-watermark.helpers';
import { nonEmpty } from '../../common/testing/narrow';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const OLD_SECONDS = 3600;
const RECENT_SECONDS = 1200;

/** UTC `date_trunc` keys of a session start, one per rollup period. */
function bucketKeys(start: Date): string[] {
  const day = start.toISOString().slice(0, 10);
  const midnight = new Date(`${day}T00:00:00Z`);
  const monday = new Date(
    midnight.getTime() - ((midnight.getUTCDay() + 6) % 7) * DAY,
  );
  return [
    `day:${day}`,
    `week:${monday.toISOString().slice(0, 10)}`,
    `month:${day.slice(0, 7)}`,
  ];
}

/** Rows one catch-up batch upserts for one user/game: its distinct buckets. */
function batchUpserts(starts: Date[]): number {
  return new Set(starts.flatMap(bucketKeys)).size;
}

describe('aggregateRollups — missed-cron watermark (ROK-2437)', () => {
  let testApp: TestApp;
  let userId: number;
  let gameId: number;
  let jobId: number;

  beforeAll(async () => {
    testApp = await getTestApp();
    await testApp.db
      .insert(schema.cronJobs)
      .values({
        name: DAILY_ROLLUP_JOB_NAME,
        source: 'core',
        cronExpression: '40 0 5 * * *',
      })
      .onConflictDoNothing({ target: schema.cronJobs.name });
    const [job] = nonEmpty(
      await testApp.db
        .select({ id: schema.cronJobs.id })
        .from(schema.cronJobs)
        .where(eq(schema.cronJobs.name, DAILY_ROLLUP_JOB_NAME)),
      'daily rollup cron job',
    );
    jobId = job.id;
  });

  async function clearExecutions(): Promise<void> {
    await testApp.db
      .delete(schema.cronJobExecutions)
      .where(eq(schema.cronJobExecutions.cronJobId, jobId));
  }

  beforeEach(async () => {
    await clearExecutions();
    const [game] = nonEmpty(
      await testApp.db
        .insert(schema.games)
        .values({ name: 'Rollup Watermark', slug: 'rollup-watermark' })
        .returning(),
      'game',
    );
    gameId = game.id;
    const [user] = nonEmpty(
      await testApp.db
        .insert(schema.users)
        .values({
          discordId: 'd:rollup-watermark',
          username: 'rollup-watermark',
          role: 'member',
        })
        .returning(),
      'user',
    );
    userId = user.id;
  });

  afterEach(async () => {
    await clearExecutions();
    testApp.seed = await truncateAllTables(testApp.db);
  });

  function ago(ms: number): Date {
    return new Date(Date.now() - ms);
  }

  async function seedExecution(status: string, startedAt: Date) {
    await testApp.db.insert(schema.cronJobExecutions).values({
      cronJobId: jobId,
      status,
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 1000),
      durationMs: 1000,
    });
  }

  async function seedSession(startedAt: Date, seconds: number) {
    await testApp.db.insert(schema.gameActivitySessions).values({
      userId,
      gameId,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seconds * 1000),
      durationSeconds: seconds,
      discordActivityName: 'Rollup Watermark',
    });
  }

  async function rollups() {
    return testApp.db
      .select({
        period: schema.gameActivityRollups.period,
        periodStart: schema.gameActivityRollups.periodStart,
        total: schema.gameActivityRollups.totalSeconds,
      })
      .from(schema.gameActivityRollups)
      .where(eq(schema.gameActivityRollups.gameId, gameId))
      .orderBy(
        asc(schema.gameActivityRollups.period),
        asc(schema.gameActivityRollups.periodStart),
      );
  }

  async function totalFor(period: string): Promise<number> {
    const rows = await rollups();
    return rows
      .filter((r) => r.period === period)
      .reduce((sum, r) => sum + r.total, 0);
  }

  /** What the cron does: no explicit `since`. */
  async function runCron(
    logger: Logger = new Logger('rollup-watermark-test'),
  ): Promise<void> {
    await aggregateRollups(testApp.db, logger);
  }

  it('rolls up sessions missed during a 5-day outage into correct day/week/month buckets', async () => {
    await seedExecution('completed', ago(5 * DAY));
    await seedExecution('failed', ago(2 * DAY));
    const first = ago(4 * DAY);
    const second = ago(3 * DAY);
    await seedSession(first, OLD_SECONDS);
    await seedSession(second, OLD_SECONDS);

    await runCron();

    const dayStarts = (await rollups())
      .filter((r) => r.period === 'day')
      .map((r) => [r.periodStart, r.total]);
    expect(dayStarts).toEqual([
      [first.toISOString().slice(0, 10), OLD_SECONDS],
      [second.toISOString().slice(0, 10), OLD_SECONDS],
    ]);
    expect(await totalFor('week')).toBe(2 * OLD_SECONDS);
    expect(await totalFor('month')).toBe(2 * OLD_SECONDS);
  });

  it('changes nothing when the catch-up run is repeated', async () => {
    await seedExecution('completed', ago(5 * DAY));
    await seedSession(ago(4 * DAY), OLD_SECONDS);
    await seedSession(ago(3 * DAY), OLD_SECONDS);

    await runCron();
    const afterFirst = await rollups();
    await runCron();

    expect(await rollups()).toEqual(afterFirst);
  });

  it('catches up from the oldest kept run when pruning left no completed run', async () => {
    const oldestKept = ago(6 * DAY);
    await seedExecution('failed', oldestKept);
    await seedExecution('failed', ago(1 * DAY));
    await seedSession(ago(4 * DAY), OLD_SECONDS);
    const logger = new Logger('rollup-watermark-test');
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await runCron(logger);

    expect(await totalFor('day')).toBe(OLD_SECONDS);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(oldestKept.toISOString()),
    );
  });

  it('catches up across a 7-day batch boundary with no gap and no overlap', async () => {
    const anchor = ago(12 * DAY);
    await seedExecution('completed', anchor);
    // Batching starts at the earliest dirty session's end (inFirst's), not
    // at cutoff = anchor − 1 h → batch 1 = [inFirst end, boundary), batch 2
    // open. Both bounds are exact session ends, so `>=`/`<` are both pinned.
    const inFirst = ago(10 * DAY);
    const boundary = new Date(inFirst.getTime() + OLD_SECONDS * 1000 + 7 * DAY);
    const onBoundary = new Date(boundary.getTime() - OLD_SECONDS * 1000);
    const inOpen = ago(1 * DAY);
    for (const start of [inFirst, onBoundary, inOpen]) {
      await seedSession(start, OLD_SECONDS); // onBoundary ends AT the boundary
    }
    const logger = new Logger('rollup-watermark-test');
    const log = jest.spyOn(logger, 'log').mockImplementation(() => undefined);

    await runCron(logger);

    // Three distinct days: a session lost at the boundary drops a day total.
    expect(await totalFor('day')).toBe(3 * OLD_SECONDS);
    expect(await totalFor('week')).toBe(3 * OLD_SECONDS);
    expect(await totalFor('month')).toBe(3 * OLD_SECONDS);
    // Totals cannot see an overlap (recompute is idempotent); the per-batch
    // upsert count can: `<=` or no upper bound re-dirties onBoundary in batch 1.
    const upserts =
      batchUpserts([inFirst]) + batchUpserts([onBoundary, inOpen]);
    expect(log).toHaveBeenCalledWith(
      `Recomputed ${upserts} rollup row(s) across 1 game(s) in 2 catch-up batch(es)`,
    );
  });

  it('keeps the 48 h window after a normal daily run', async () => {
    await seedExecution('completed', ago(1 * DAY));
    const recent = ago(2 * HOUR);
    await seedSession(ago(4 * DAY), OLD_SECONDS);
    await seedSession(recent, RECENT_SECONDS);

    await runCron();

    const days = (await rollups()).filter((r) => r.period === 'day');
    expect(days.map((r) => [r.periodStart, r.total])).toEqual([
      [recent.toISOString().slice(0, 10), RECENT_SECONDS],
    ]);
  });

  it('keeps the 48 h window when the job has no history yet', async () => {
    await seedSession(ago(4 * DAY), OLD_SECONDS);

    await runCron();

    expect(await rollups()).toEqual([]);
  });
});
