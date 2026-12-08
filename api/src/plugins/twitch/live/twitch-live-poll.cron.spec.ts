/**
 * ROK-2446 — the Twitch live poll cron checks the plugin before it enters
 * executeWithTracking: while twitch is off a tick clears the live key and the
 * Jobs page records no run.
 */
import type { CronJobService } from '../../../cron-jobs/cron-job.service';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { TwitchLivePollCron } from './twitch-live-poll.cron';
import type { TwitchLivePollService } from './twitch-live-poll.service';
import { TWITCH_LIVE_JOB_NAME } from './twitch-live.constants';

function build(active: boolean) {
  const poll = {
    runTick: jest
      .fn()
      .mockResolvedValue({ status: 'ran', live: 0, transitions: 0 }),
    clearLiveSnapshot: jest.fn().mockResolvedValue(undefined),
  };
  const cronJobService = {
    executeWithTracking: jest.fn(
      async (_name: string, fn: () => Promise<unknown>) => {
        await fn();
      },
    ),
  };
  const registry = { isActive: jest.fn(() => active) };
  const cron = new TwitchLivePollCron(
    poll as unknown as TwitchLivePollService,
    cronJobService as unknown as CronJobService,
    registry as unknown as PluginRegistryService,
  );
  return { cron, poll, cronJobService, registry };
}

describe('TwitchLivePollCron.tick (ROK-2446)', () => {
  it('twitch inactive: clears the live key and never enters executeWithTracking', async () => {
    const { cron, poll, cronJobService, registry } = build(false);
    await cron.tick();
    expect(registry.isActive).toHaveBeenCalledWith(TWITCH_PLUGIN_ID);
    expect(cronJobService.executeWithTracking).not.toHaveBeenCalled();
    expect(poll.runTick).not.toHaveBeenCalled();
    expect(poll.clearLiveSnapshot).toHaveBeenCalledTimes(1);
  });

  it('twitch active: runs one tracked tick and leaves the key alone', async () => {
    const { cron, poll, cronJobService } = build(true);
    await cron.tick();
    expect(cronJobService.executeWithTracking).toHaveBeenCalledTimes(1);
    expect(cronJobService.executeWithTracking).toHaveBeenCalledWith(
      TWITCH_LIVE_JOB_NAME,
      expect.any(Function),
    );
    expect(poll.runTick).toHaveBeenCalledTimes(1);
    expect(poll.clearLiveSnapshot).not.toHaveBeenCalled();
  });
});
