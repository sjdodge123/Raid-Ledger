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
  async function runCron(): Promise<void> {
    await aggregateRollups(testApp.db, new Logger('rollup-watermark-test'));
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
    await seedExecution('failed', ago(6 * DAY));
    await seedExecution('failed', ago(1 * DAY));
    await seedSession(ago(4 * DAY), OLD_SECONDS);

    await runCron();

    expect(await totalFor('day')).toBe(OLD_SECONDS);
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
