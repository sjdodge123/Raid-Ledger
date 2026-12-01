import { Module, forwardRef, type OnModuleInit } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module';
import { ChannelMirrorModule } from '../discord-bot/channel-mirror/channel-mirror.module';
import { SettingsModule } from '../settings/settings.module';
import { HubWelcomeModule } from '../discord-bot/hub-welcome/hub-welcome.module';
import { GuildAccessService } from './guild-access.service';
import { GuildDiscordController } from './guild-discord.controller';
import { GuildDiscordService } from './guild-discord.service';
import { GuildEditorGuard } from './guild-editor.guard';
import { GuildEditorOrTopRankGuard } from './guild-editor-or-top-rank.guard';
import { GuildEditorsService } from './guild-editors.service';
import { GuildLeaderGuard } from './guild-leader.guard';
import { GuildProfileService } from './guild-profile.service';
import { HubKindActiveGuard } from './hub-kind-active.guard';
import { HubOnboardingController } from './hub-onboarding.controller';
import { HubOnboardingService } from './hub-onboarding.service';
import { HubKindRegistry } from './hub-kind.registry';
import { setActiveHubKindsSource } from '../discord-bot/channel-lifecycle/hub-link.resolver';
import { HubEventTagger } from './hub-event-tagger';
import { HubMineController } from './hub-mine.controller';
import { HubTaggableController } from './hub-taggable.controller';
import { HubTaggableService } from './hub-taggable.service';
import { HubNotificationMuteController } from './hub-notification-mute.controller';
import { HubController } from './hub.controller';
import { HubService } from './hub.service';
import { HubRenameService } from './hub-rename.service';
import { HubVisibleGuard } from './hub-visible.guard';
import { HubWidgetPrefsService } from './hub-widget-prefs.service';
import { HubPostRelayService } from './posts/hub-post-relay.service';
import { HubPostsController } from './posts/hub-posts.controller';
import { HubPostsService } from './posts/hub-posts.service';
import { HubForumController } from './forum/hub-forum.controller';
import { HubForumService } from './forum/hub-forum.service';
import { HubForumGuestClaimListener } from './forum/hub-forum-guest-claim.listener';
import { EventDiscussionListener } from './forum/event-discussion/event-discussion.listener';
import { PollDiscussionListener } from './forum/subject-discussion/poll-discussion.listener';
import { LineupDiscussionListener } from './forum/subject-discussion/lineup-discussion.listener';
import { PollDiscussionController } from './forum/subject-discussion/poll-discussion.controller';
import { PollDiscussionService } from './forum/subject-discussion/poll-discussion.service';
import { LineupDiscussionController } from './forum/subject-discussion/lineup-discussion.controller';
import { LineupDiscussionService } from './forum/subject-discussion/lineup-discussion.service';
import { EventDiscussionController } from './forum/event-discussion/event-discussion.controller';
import { EventDiscussionService } from './forum/event-discussion/event-discussion.service';
import { RosterPingModule } from './forum/roster-ping/roster-ping.module';
import { HubSessionNoteController } from './session-note/hub-session-note.controller';
import { HubSessionNoteService } from './session-note/hub-session-note.service';
import { CommunityHubKindAdapter } from './community/community-hub-kind.adapter';
import { HubClaimController } from './claim/hub-claim.controller';
import { HubClaimRegistryModule } from './claim/hub-claim-registry.module';
import { HubClaimService } from './claim/hub-claim.service';
import { CORE_PLUGIN_ID } from '@raid-ledger/contract';
import { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';
import {
  EVENT_GUILD_TAGGER_KEY,
  EXTENSION_POINTS,
} from '../plugins/plugin-host/extension-points';

/**
 * ROK-1830 S2a: the game-agnostic guild hub core — access/ladder, editors,
 * profile and the Discord mirror. Game plugins import it and register their
 * hub kind under `EXTENSION_POINTS.HUB_KIND`. Core routes live at
 * `guilds/:id` (ROK-1831); `/plugins/wow/guilds/**` stay as WoW aliases.
 */
@Module({
  imports: [
    ActivityLogModule,
    ChannelMirrorModule,
    SettingsModule,
    HubWelcomeModule,
    HubClaimRegistryModule,
    // ROK-2390: the event-discussion reply path pings the roster on `@event`.
    forwardRef(() => RosterPingModule),
  ],
  // Order matters (ROK-1831): the literal `guilds/onboarding` and
  // `guilds/mine` / `guilds/taggable` must register before `guilds/:id`.
  controllers: [
    HubOnboardingController,
    HubMineController,
    HubTaggableController,
    HubController,
    HubNotificationMuteController,
    GuildDiscordController,
    HubPostsController,
    HubForumController,
    EventDiscussionController,
    PollDiscussionController,
    LineupDiscussionController,
    HubSessionNoteController,
    HubClaimController,
  ],
  providers: [
    GuildAccessService,
    GuildEditorGuard,
    GuildEditorOrTopRankGuard,
    GuildLeaderGuard,
    GuildEditorsService,
    GuildProfileService,
    GuildDiscordService,
    HubKindActiveGuard,
    HubKindRegistry,
    HubOnboardingService,
    HubService,
    HubTaggableService,
    HubRenameService,
    HubVisibleGuard,
    HubWidgetPrefsService,
    HubEventTagger,
    HubPostRelayService,
    HubPostsService,
    HubForumService,
    HubForumGuestClaimListener,
    EventDiscussionListener,
    PollDiscussionListener,
    LineupDiscussionListener,
    PollDiscussionService,
    LineupDiscussionService,
    EventDiscussionService,
    HubSessionNoteService,
    CommunityHubKindAdapter,
    HubClaimService,
  ],
  exports: [
    GuildAccessService,
    HubKindActiveGuard,
    GuildEditorGuard,
    GuildEditorOrTopRankGuard,
    GuildLeaderGuard,
    GuildEditorsService,
    GuildProfileService,
    HubKindRegistry,
    HubOnboardingService,
    HubService,
    HubVisibleGuard,
    HubPostsService,
    CommunityHubKindAdapter,
    HubClaimRegistryModule,
  ],
})
export class GuildsCoreModule implements OnModuleInit {
  constructor(
    private readonly plugins: PluginRegistryService,
    private readonly tagger: HubEventTagger,
    private readonly communityHubs: CommunityHubKindAdapter,
    private readonly hubKinds: HubKindRegistry,
  ) {}

  /** ROK-1831 Q2 / ROK-1969 D5: the Core plugin owns event tagging + `game_community`. */
  onModuleInit(): void {
    this.plugins.registerAdapter(
      EXTENSION_POINTS.EVENT_GUILD_TAGGER,
      EVENT_GUILD_TAGGER_KEY,
      this.tagger,
      { ownerPluginId: CORE_PLUGIN_ID },
    );
    // ROK-1870 A4: core owns `game_community`; Core is always active (ROK-1969 D3).
    this.plugins.registerAdapter(
      EXTENSION_POINTS.HUB_KIND,
      'game_community',
      this.communityHubs,
      { ownerPluginId: CORE_PLUGIN_ID },
    );
    // ROK-1428 Codex r17 P2: embeds + channel auto-link skip a hub kind whose
    // plugin is off (its URLs 403 via `HubKindRegistry.require`).
    setActiveHubKindsSource(() => this.hubKinds.active().map((a) => a.kind));
  }
}
