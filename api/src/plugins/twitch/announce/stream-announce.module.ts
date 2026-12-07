import { Module } from '@nestjs/common';
import { DiscordBotModule } from '../../../discord-bot/discord-bot.module';
import { SettingsModule } from '../../../settings/settings.module';
import { StreamAnnounceCarryOverService } from './stream-announce-carryover.service';
import { StreamAnnounceChannelController } from './stream-announce-channel.controller';
import { StreamAnnounceDemoController } from './stream-announce-demo.controller';
import { StreamAnnounceOptInController } from './stream-announce-optin.controller';
import { StreamAnnounceListener } from './stream-announce.listener';
import { StreamAnnounceService } from './stream-announce.service';

/**
 * ROK-2412 — go-live announcements: the went-live listener, the announcer,
 * the player's opt-in route and its DEMO_MODE fixture. Imported by
 * `TwitchModule`. `SettingsModule` feeds the fixture's `DemoModeGuard` (it
 * fails closed without it) and the Stream Announcements Channel setting.
 * ROK-2415: the admin channel route and the boot-time carry-over of legacy
 * `stream-announcements` bindings into that setting.
 */
@Module({
  imports: [DiscordBotModule, SettingsModule],
  controllers: [
    StreamAnnounceDemoController,
    StreamAnnounceOptInController,
    StreamAnnounceChannelController,
  ],
  providers: [
    StreamAnnounceService,
    StreamAnnounceListener,
    StreamAnnounceCarryOverService,
  ],
})
export class StreamAnnounceModule {}
