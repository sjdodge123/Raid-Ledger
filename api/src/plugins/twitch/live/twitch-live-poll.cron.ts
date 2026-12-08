/**
 * ROK-2410 — the Twitch live poll, every 2 minutes. Pausing the job on the
 * Jobs page stops polling. Declared as `TwitchLivePoll_tick` under `twitch`
 * in HUB_PLUGIN_MANIFESTS.
 */
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronJobService } from '../../../cron-jobs/cron-job.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { TWITCH_LIVE_JOB_NAME } from './twitch-live.constants';
import { TwitchLivePollService } from './twitch-live-poll.service';

@Injectable()
export class TwitchLivePollCron {
  constructor(
    private readonly poll: TwitchLivePollService,
    private readonly cronJobService: CronJobService,
    private readonly registry: PluginRegistryService,
  ) {}

  /**
   * `false` = a no-op tick (gated); a failed Helix tick reports degraded.
   * Twitch off: clear the live key and return before executeWithTracking,
   * so the Jobs page records no run every 2 min (ROK-2446).
   */
  @Cron('0 */2 * * * *', { name: 'TwitchLivePoll_tick' })
  async tick(): Promise<void> {
    if (!this.registry.isActive(TWITCH_PLUGIN_ID)) {
      await this.poll.clearLiveSnapshot();
      return;
    }
    await this.cronJobService.executeWithTracking(
      TWITCH_LIVE_JOB_NAME,
      async () => {
        const outcome = await this.poll.runTick();
        if (outcome.status === 'failed') return { degraded: true };
        return outcome.status === 'ran';
      },
    );
  }
}
