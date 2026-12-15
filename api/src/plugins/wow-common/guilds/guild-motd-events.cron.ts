/**
 * ROK-2458 §2 — every 15 minutes, recompose the MOTD of every guild that
 * follows its events: covers time passing (an event starting, the 7-day
 * window sliding), retags and debounce timers lost to a restart. Owned by
 * `blizzard`: an inactive plugin returns before the tracked run.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronJobService } from '../../../cron-jobs/cron-job.service';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { WOW_COMMON_MANIFEST } from '../manifest';
import type { Db } from './guild-ingame-text.queries';
import { findMotdFollowingGuildIds } from './guild-motd-events.queries';
import { GuildMotdEventsService } from './guild-motd-events.service';

/** Named by this constant in `@Cron` below (the scan's name pattern has no `-`; it resolves the constant). */
export const WOW_GUILD_MOTD_EVENTS_SWEEP_JOB = 'wow-guild-motd-events-sweep';

@Injectable()
export class GuildMotdEventsCron {
  private readonly logger = new Logger(GuildMotdEventsCron.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly cronJobService: CronJobService,
    private readonly registry: PluginRegistryService,
    private readonly motd: GuildMotdEventsService,
  ) {}

  @Cron('0 */15 * * * *', { name: WOW_GUILD_MOTD_EVENTS_SWEEP_JOB })
  async sweep(): Promise<void> {
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) return;
    await this.cronJobService.executeWithTracking(
      WOW_GUILD_MOTD_EVENTS_SWEEP_JOB,
      async () => (await this.runOnce()) > 0,
    );
  }

  /** Recompose every enabled guild; returns how many MOTDs changed. */
  async runOnce(now: Date = new Date()): Promise<number> {
    let written = 0;
    for (const guildId of await findMotdFollowingGuildIds(this.db)) {
      try {
        if (await this.motd.recompose(guildId, now)) written++;
      } catch (err) {
        this.logger.error(`MOTD events sweep failed for guild ${guildId}`, err);
      }
    }
    return written;
  }
}
