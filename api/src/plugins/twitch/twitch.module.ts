import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { bestEffortInit } from '../../common/lifecycle.util';
import { CronJobModule } from '../../cron-jobs/cron-job.module';
import { SettingsModule } from '../../settings/settings.module';
import { UsersModule } from '../../users/users.module';
import { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { StreamAnnounceModule } from './announce/stream-announce.module';
import { TwitchLinkController } from './link/twitch-link.controller';
import { TwitchLinkService } from './link/twitch-link.service';
import { TwitchRedirectUriController } from './link/twitch-redirect-uri.controller';
import { StreamLinksController } from './links/stream-links.controller';
import { StreamLinksService } from './links/stream-links.service';
import { TwitchAppTokenService } from './live/twitch-app-token.service';
import { TwitchLivePollCron } from './live/twitch-live-poll.cron';
import { TwitchLivePollService } from './live/twitch-live-poll.service';
import { TwitchLiveController } from './live/twitch-live.controller';
import { TwitchLiveReadService } from './live/twitch-live-read.service';
import { TwitchDemoTestController } from './twitch-demo-test.controller';
import { TWITCH_MANIFEST } from './twitch.manifest';

/**
 * Twitch plugin (ROK-2410). On by default: registers its manifest and
 * auto-installs it active (Discord precedent); an admin can deactivate it.
 * Live status: `TwitchLivePollCron` polls Helix every 2 minutes into Redis.
 */
@Module({
  // AuthModule: LinkNonceService for the verify hops (ROK-2411).
  imports: [
    UsersModule,
    SettingsModule,
    CronJobModule,
    AuthModule,
    StreamAnnounceModule,
  ],
  controllers: [
    StreamLinksController,
    TwitchLiveController,
    TwitchDemoTestController,
    TwitchLinkController,
    TwitchRedirectUriController,
  ],
  providers: [
    StreamLinksService,
    TwitchAppTokenService,
    TwitchLivePollService,
    TwitchLivePollCron,
    TwitchLiveReadService,
    TwitchLinkService,
  ],
  exports: [StreamLinksService, TwitchAppTokenService, TwitchLivePollService],
})
export class TwitchModule implements OnModuleInit {
  private readonly logger = new Logger(TwitchModule.name);

  constructor(private readonly pluginRegistry: PluginRegistryService) {}

  async onModuleInit(): Promise<void> {
    this.pluginRegistry.registerManifest(TWITCH_MANIFEST);
    await bestEffortInit('TwitchModule.init', this.logger, async () => {
      await this.pluginRegistry.ensureInstalled(TWITCH_MANIFEST.id);
      this.logger.log('Twitch plugin initialized');
    });
  }
}
