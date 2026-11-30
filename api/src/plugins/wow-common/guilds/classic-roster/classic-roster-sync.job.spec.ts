/**
 * ROK-2266 ruling 9 (review MINOR-1) — the Classic cron stops once Blizzard
 * keeps throttling: after CLASSIC_RATE_LIMIT_STOP_AFTER consecutive guilds
 * whose D5 backoff ran out, the rest of the run is skipped. No DB, no
 * Blizzard call, the D6 gap is stubbed (no wall-clock wait).
 */
import { Test } from '@nestjs/testing';
import { DrizzleAsyncProvider } from '../../../../drizzle/drizzle.module';
import { SettingsService } from '../../../../settings/settings.service';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import {
  CLASSIC_RATE_LIMIT_STOP_AFTER,
  CLASSIC_SYNC_GAP_MS,
  ClassicRosterSyncJob,
} from './classic-roster-sync.job';
import {
  ClassicRosterSyncService,
  type ClassicRosterSyncResult,
} from './classic-roster-sync.service';

const OK: ClassicRosterSyncResult = {
  status: 'ok',
  updated: 1,
  inserted: 0,
  departed: 0,
};
const THROTTLED: ClassicRosterSyncResult = { status: 'rate_limited' };

let job: ClassicRosterSyncJob;
const syncGuild = jest.fn<Promise<ClassicRosterSyncResult>, [number]>();

async function runOver(
  results: Record<number, ClassicRosterSyncResult>,
): ReturnType<ClassicRosterSyncJob['run']> {
  const ids = Object.keys(results).map(Number);
  jest.spyOn(job, 'listDueClassicGuildIds').mockResolvedValue(ids);
  syncGuild.mockImplementation((id) => Promise.resolve(results[id] ?? OK));
  return job.run();
}

beforeEach(async () => {
  syncGuild.mockReset();
  const moduleRef = await Test.createTestingModule({
    providers: [
      ClassicRosterSyncJob,
      { provide: DrizzleAsyncProvider, useValue: {} },
      {
        provide: ClassicRosterSyncService,
        useValue: { syncClassicGuildRoster: syncGuild },
      },
      {
        provide: BlizzardClassicGuildClient,
        useValue: { isConfigured: jest.fn().mockResolvedValue(true) },
      },
      {
        provide: SettingsService,
        useValue: { get: jest.fn().mockResolvedValue(null) },
      },
    ],
  }).compile();
  job = moduleRef.get(ClassicRosterSyncJob);
  jest.spyOn(job, 'pause').mockResolvedValue(undefined);
});

describe('ClassicRosterSyncJob.run — sustained 429 (ruling 9)', () => {
  it('stops after consecutive rate-limited guilds and skips the rest', async () => {
    expect(CLASSIC_RATE_LIMIT_STOP_AFTER).toBe(2);
    const tally = await runOver({
      1: THROTTLED,
      2: THROTTLED,
      3: OK,
      4: OK,
      5: OK,
    });
    expect(syncGuild.mock.calls.map(([id]) => id)).toEqual([1, 2]);
    expect(tally).toMatchObject({ ok: 0, rateLimited: 2, skipped: 3 });
  });

  it('a guild that is not throttled resets the count', async () => {
    const tally = await runOver({ 1: THROTTLED, 2: OK, 3: THROTTLED, 4: OK });
    expect(syncGuild.mock.calls.map(([id]) => id)).toEqual([1, 2, 3, 4]);
    expect(tally).toMatchObject({ ok: 2, rateLimited: 2, skipped: 0 });
  });

  it('a failing guild resets the count too and never stops the loop', async () => {
    const ids = [1, 2, 3, 4];
    jest.spyOn(job, 'listDueClassicGuildIds').mockResolvedValue(ids);
    syncGuild
      .mockResolvedValueOnce(THROTTLED)
      .mockRejectedValueOnce(new Error('upstream 500'))
      .mockResolvedValueOnce(THROTTLED)
      .mockResolvedValueOnce(OK);
    const tally = await job.run();
    expect(syncGuild).toHaveBeenCalledTimes(4);
    expect(tally).toMatchObject({ ok: 1, rateLimited: 2, error: 1 });
  });

  it('waits the D6 gap between guilds through the stubbed pause', async () => {
    await runOver({ 1: OK, 2: OK, 3: OK });
    expect(job.pause).toHaveBeenCalledTimes(2);
    expect(job.pause).toHaveBeenCalledWith(CLASSIC_SYNC_GAP_MS);
  });
});
