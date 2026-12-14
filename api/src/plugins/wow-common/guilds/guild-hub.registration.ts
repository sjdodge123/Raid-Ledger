/**
 * The WoW guild hub's Nest classes, spread into `WowCommonModule` (keeps that
 * module under the 300-line limit, like `blizzard-roster-sync.registration`).
 */
import * as rosterSync from './blizzard-roster-sync.registration';
import * as classicRoster from './classic-roster/classic-roster.registration';
import { GuildAddonsService } from './guild-addons.service';
import { GuildBlizzardRosterController } from './guild-blizzard-roster.controller';
import { GuildBlizzardRosterService } from './guild-blizzard-roster.service';
import { GuildContentController } from './guild-content.controller';
import { GuildContributionsController } from './guild-contributions.controller';
import { GuildContributionsService } from './guild-contributions.service';
import { GuildIngameTextController } from './guild-ingame-text.controller';
import { GuildIngameTextService } from './guild-ingame-text.service';
import { GuildMotdEventsCron } from './guild-motd-events.cron';
import { GuildMotdEventsListener } from './guild-motd-events.listener';
import { GuildMotdEventsService } from './guild-motd-events.service';
import { GuildMotdSettingsService } from './guild-motd-settings.service';
import { GuildPageService } from './guild-page.service';
import { GuildRecruitmentController } from './guild-recruitment.controller';
import { GuildRecruitmentService } from './guild-recruitment.service';
import { GuildRaidsService } from './guild-raids.service';
import { GuildPublicCardSettingsController } from './public-card/guild-public-card-settings.controller';
import { GuildPublicCardService } from './public-card/guild-public-card.service';
import { PublicGuildCardController } from './public-card/public-guild-card.controller';
import { GuildProgressionController } from './progression/guild-progression.controller';
import { GuildProgressionService } from './progression/guild-progression.service';
import { GuildsController } from './guilds.controller';
import { JoinGateService } from './join-gate/join-gate.service';
import { CharacterOwnerAdminController } from './roster-claim/character-owner.admin.controller';
import { CharacterOwnerAdminService } from './roster-claim/character-owner.admin.service';
import { RosterClaimController } from './roster-claim/roster-claim.controller';
import { RosterClaimService } from './roster-claim/roster-claim.service';
import { WowHubClaimProvider } from './roster-claim/wow-hub-claim.provider';
import { RosterMemberController } from './roster-member/roster-member.controller';
import { RosterMemberService } from './roster-member/roster-member.service';

/** Hub page/content/roster routes + ROK-2128 Add character → Guild roster + ROK-2136 in-game text + ROK-2148 contributions + ROK-1789 recruitment + progression. */
export const CONTROLLERS = [
  GuildsController,
  GuildContentController,
  GuildIngameTextController,
  GuildRecruitmentController,
  // ROK-1813: opt-in public visitor card (editor toggle + unguarded read).
  GuildPublicCardSettingsController,
  PublicGuildCardController,
  GuildProgressionController,
  GuildContributionsController,
  GuildBlizzardRosterController,
  ...rosterSync.CONTROLLERS,
  // ROK-2266: Classic roster Sync now (`…/classic-roster/sync`).
  ...classicRoster.CONTROLLERS,
  RosterClaimController,
  CharacterOwnerAdminController,
  RosterMemberController,
];

/** Hub services + the Blizzard roster sync + ROK-2128 roster claim + ROK-2136 in-game text + ROK-2148 contributions + ROK-1789 recruitment + progression. */
export const PROVIDERS = [
  GuildPageService,
  GuildRaidsService,
  GuildAddonsService,
  GuildIngameTextService,
  // ROK-2458: the MOTD follows this week's events (composer, triggers, sweep).
  GuildMotdEventsService,
  GuildMotdSettingsService,
  GuildMotdEventsListener,
  GuildMotdEventsCron,
  GuildRecruitmentService,
  GuildPublicCardService,
  GuildProgressionService,
  GuildContributionsService,
  GuildBlizzardRosterService,
  ...rosterSync.PROVIDERS,
  // ROK-2266: realmed Classic guild roster sync (client, service, job).
  ...classicRoster.PROVIDERS,
  RosterClaimService,
  // ROK-2153 S5: the core "claim your character" provider for WoW guild hubs.
  WowHubClaimProvider,
  CharacterOwnerAdminService,
  JoinGateService,
  RosterMemberService,
];
