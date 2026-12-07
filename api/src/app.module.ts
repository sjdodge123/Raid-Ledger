import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DrizzleModule } from './drizzle/drizzle.module';
import { ConfigModule } from '@nestjs/config';
import { PerfLoggingInterceptor } from './common/perf-logging.interceptor';
import { PerfMemoryMonitor } from './common/perf-memory-monitor';

import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { AdminModule } from './admin/admin.module';
import { IgdbModule } from './igdb/igdb.module';
import { EventsModule } from './events/events.module';
import { CharactersModule } from './characters/characters.module';
import { AvailabilityModule } from './availability/availability.module';
import { RedisModule } from './redis/redis.module';
import { SystemModule } from './system/system.module';
import { SetupClaimModule } from './setup-claim/setup-claim.module';
import { SettingsModule } from './settings/settings.module';
import { NotificationModule } from './notifications/notification.module';
import { PluginHostModule } from './plugins/plugin-host/plugin-host.module';
import { WowCommonModule } from './plugins/wow-common';
import { GuildsCoreModule } from './guilds/guilds-core.module';
import { CommunityProposalsModule } from './guilds/community/community-proposals.module';
import { CommunityHubsModule } from './guilds/community/community-hubs.module';
import { DiscordModule } from './plugins/discord';
import { CorePluginModule } from './plugins/core';
import { PelicanModule } from './plugins/pelican';
import { ServerPresenceReaderModule } from './plugins/pelican/presence/server-presence-reader.module';
import { ValheimModule } from './plugins/valheim';
import { Bg3Module } from './plugins/bg3';
import { MinecraftModule } from './plugins/minecraft';
import { TwitchModule } from './plugins/twitch';
import { RateLimitModule } from './throttler/throttler.module';
import { QueueModule } from './queue/queue.module';
import { RelayModule } from './relay/relay.module';
import { FeedbackModule } from './feedback/feedback.module';
import { VersionModule } from './version/version.module';
import { DiscordBotModule } from './discord-bot/discord-bot.module';
import { OwnerDiscordNamesModule } from './discord-bot/member-names/owner-discord-names.module';
import { AdHocServerPresenceModule } from './discord-bot/ad-hoc-server-presence.module';
import { AiChatModule } from './plugins/ai/ai-chat/ai-chat.module';
import { AiModule } from './plugins/ai/ai.module';
import { DiscoveryCategoriesModule } from './plugins/ai/discovery-categories/discovery-categories.module';
import { SentryModule } from '@sentry/nestjs/setup';
import { SentryEnvModule } from './sentry/sentry-env.module';
import { CronJobModule } from './cron-jobs/cron-job.module';
import { BackupModule } from './backup/backup.module';
import { EnrichmentsModule } from './enrichments/enrichments.module';
import { SteamModule } from './steam/steam.module';
import { ItadModule } from './itad/itad.module';
import { CooptimusModule } from './cooptimus/cooptimus.module';
import { LogsModule } from './logs/logs.module';
import { LineupsModule } from './lineups/lineups.module';
import { SchedulingModule } from './lineups/scheduling/scheduling.module';
import { StandalonePollModule } from './lineups/standalone-poll/standalone-poll.module';
import { LfgModule } from './lfg/lfg.module';
import { LfmEmbedModule } from './discord-bot/lfm/lfm-embed.module';
import { LfgBoardModule } from './discord-bot/lfg-board/lfg-board.module';
import { ThreadMirrorModule } from './discord-bot/thread-mirror/thread-mirror.module';
import { TasteProfileModule } from './taste-profile/taste-profile.module';
import { GameTasteModule } from './game-taste/game-taste.module';
import { CommunityInsightsModule } from './community-insights/community-insights.module';
import { SlowQueriesModule } from './slow-queries/slow-queries.module';
import { CspReportModule } from './csp-report/csp-report.module';
import { HubMediaModule } from './hub-media/hub-media.module';
import { HubCrestModule } from './guilds/crest/hub-crest.module';
import { HubMediaChannelModule } from './discord-bot/hub-media-channel/hub-media-channel.module';
import { HubForumDiscordModule } from './guilds/forum/discord/hub-forum-discord.module';
import { GamesLookupModule } from './games-lookup/games-lookup.module';
import { CalendarSyncModule } from './calendar-sync/calendar-sync.module';
import { CompanionModule } from './companion/companion.module';
import { API_ENV_FILE } from './sentry/telemetry-policy';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: API_ENV_FILE }),
    EventEmitterModule.forRoot({ maxListeners: 50 }),
    ScheduleModule.forRoot(),
    RateLimitModule,
    QueueModule,
    DrizzleModule,
    RedisModule,
    PluginHostModule,
    // ROK-466: CharactersModule MUST come before UsersModule so that
    // GET /users/me/characters (specific) registers before
    // GET /users/:id/characters (parameterized) in UsersController.
    CharactersModule,
    UsersModule,
    AuthModule,
    AdminModule,
    IgdbModule,
    EventsModule,
    AvailabilityModule,
    SystemModule,
    SetupClaimModule,
    SettingsModule,
    NotificationModule,
    EnrichmentsModule,
    GuildsCoreModule,
    // ROK-1870: before any `hubs` module so `hubs/proposals` wins over `hubs/:id`.
    CommunityProposalsModule,
    CommunityHubsModule,
    WowCommonModule,
    CorePluginModule,
    DiscordModule,
    RelayModule,
    FeedbackModule,
    VersionModule,
    DiscordBotModule,
    // ROK-2387: global — hub services inject OwnerDiscordNamesService.
    OwnerDiscordNamesModule,
    AdHocServerPresenceModule,
    AiChatModule,
    SentryModule.forRoot(),
    SentryEnvModule,
    CronJobModule,
    BackupModule,
    SteamModule,
    ItadModule,
    CooptimusModule,
    LogsModule,
    AiModule,
    PelicanModule,
    ServerPresenceReaderModule,
    ValheimModule,
    Bg3Module,
    MinecraftModule,
    TwitchModule,
    SchedulingModule,
    LineupsModule,
    StandalonePollModule,
    LfgModule,
    LfmEmbedModule,
    LfgBoardModule,
    ThreadMirrorModule,
    TasteProfileModule,
    GameTasteModule,
    DiscoveryCategoriesModule,
    CommunityInsightsModule,
    SlowQueriesModule,
    CspReportModule,
    GamesLookupModule,
    CalendarSyncModule,
    HubMediaModule,
    HubCrestModule,
    CompanionModule,
    HubMediaChannelModule,
    HubForumDiscordModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_INTERCEPTOR, useClass: PerfLoggingInterceptor },
    PerfMemoryMonitor,
  ],
})
export class AppModule {}
