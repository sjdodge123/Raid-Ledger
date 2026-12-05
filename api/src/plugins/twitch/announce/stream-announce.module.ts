import { Module } from '@nestjs/common';
import { DiscordBotModule } from '../../../discord-bot/discord-bot.module';
import { SettingsModule } from '../../../settings/settings.module';
import { StreamAnnounceDemoController } from './stream-announce-demo.controller';
import { StreamAnnounceListener } from './stream-announce.listener';
import { StreamAnnounceService } from './stream-announce.service';

/**
 * ROK-2412 — go-live announcements: the went-live listener, the announcer
 * and its DEMO_MODE fixture. Imported by `TwitchModule`. `SettingsModule`
 * feeds the fixture's `DemoModeGuard` (it fails closed without it).
 */
@Module({
  imports: [DiscordBotModule, SettingsModule],
  controllers: [StreamAnnounceDemoController],
  providers: [StreamAnnounceService, StreamAnnounceListener],
})
export class StreamAnnounceModule {}
