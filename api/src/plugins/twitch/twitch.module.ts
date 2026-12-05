import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { bestEffortInit } from '../../common/lifecycle.util';
import { UsersModule } from '../../users/users.module';
import { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { StreamLinksController } from './links/stream-links.controller';
import { StreamLinksService } from './links/stream-links.service';
import { TWITCH_MANIFEST } from './twitch.manifest';

/**
 * Twitch plugin (ROK-2410). On by default: registers its manifest and
 * auto-installs it active (Discord precedent); an admin can deactivate it.
 * Phase C adds the live poll cron and the live route here.
 */
@Module({
  imports: [UsersModule],
  controllers: [StreamLinksController],
  providers: [StreamLinksService],
  exports: [StreamLinksService],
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
