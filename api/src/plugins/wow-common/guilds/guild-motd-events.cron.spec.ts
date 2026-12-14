/**
 * ROK-2458 §2 — the 15-minute sweep: an inactive plugin returns before the
 * tracked run; one failing guild does not stop the sweep for the others.
 */
import type { CronJobService } from '../../../cron-jobs/cron-job.service';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { Db } from './guild-ingame-text.queries';
import {
  GuildMotdEventsCron,
  WOW_GUILD_MOTD_EVENTS_SWEEP_JOB,
} from './guild-motd-events.cron';
import * as queries from './guild-motd-events.queries';
import type { GuildMotdEventsService } from './guild-motd-events.service';

jest.mock('./guild-motd-events.queries', () => ({
  findMotdFollowingGuildIds: jest.fn(),
}));

const enabledIds = jest.mocked(queries.findMotdFollowingGuildIds);
const recompose = jest.fn<Promise<boolean>, [number, Date?]>();
const executeWithTracking = jest.fn(
  async (_name: string, fn: () => Promise<unknown>) => {
    await fn();
  },
);
let active = true;
let cron: GuildMotdEventsCron;

beforeEach(() => {
  active = true;
  enabledIds.mockReset().mockResolvedValue([1, 2, 3]);
  recompose.mockReset().mockResolvedValue(true);
  executeWithTracking.mockClear();
  const registry = {
    isActive: () => active,
  } as unknown as PluginRegistryService;
  const tracker = { executeWithTracking } as unknown as CronJobService;
  const motd = { recompose } as unknown as GuildMotdEventsService;
  cron = new GuildMotdEventsCron({} as Db, tracker, registry, motd);
});

describe('GuildMotdEventsCron', () => {
  it('an inactive plugin returns before the tracked run and recomposes nothing', async () => {
    active = false;
    await cron.sweep();
    expect(executeWithTracking).not.toHaveBeenCalled();
    expect(enabledIds).not.toHaveBeenCalled();
    expect(recompose).not.toHaveBeenCalled();
  });

  it('an active plugin runs the sweep under the named tracked job', async () => {
    await cron.sweep();
    expect(executeWithTracking).toHaveBeenCalledWith(
      WOW_GUILD_MOTD_EVENTS_SWEEP_JOB,
      expect.any(Function),
    );
    expect(recompose.mock.calls.map(([id]) => id)).toEqual([1, 2, 3]);
  });

  it('one failing guild does not stop the sweep; the count is the others written', async () => {
    recompose.mockImplementation((id) =>
      id === 2 ? Promise.reject(new Error('boom')) : Promise.resolve(id === 3),
    );
    const written = await cron.runOnce(new Date('2026-12-14T12:00:00Z'));
    expect(recompose.mock.calls.map(([id]) => id)).toEqual([1, 2, 3]);
    expect(written).toBe(1);
  });
});
