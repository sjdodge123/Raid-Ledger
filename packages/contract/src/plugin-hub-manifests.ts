/**
 * ROK-1969 — the hub declaration of every plugin, keyed by plugin slug.
 * The api manifests spread these (`hub: HUB_PLUGIN_MANIFESTS.valheim`), the
 * install sheet lists them, and the api + web guard tests check every hub
 * registration against them in both directions: nothing registered without a
 * declaration, nothing declared that no code registers.
 *
 * Adding a hub widget, tab or behaviour? Declare it here under its owning
 * plugin first — shared ones go under `core`. Every plugin also declares its
 * `setup` (§3.5, `plugin-setup-requirements.ts`).
 */
import {
  CORE_PLUGIN_ID,
  PluginHubManifestSchema,
  type PluginHubManifest,
} from './plugin-hub-manifest.schema.js';
import {
  BG3_GALLERY_SOURCE_ID,
  BG3_GALLERY_SYNC_JOB_NAME,
  BG3_GAME_SLUGS,
  BG3_INGEST_SOURCE_ID,
  BG3_PLUGIN_ID,
  BG3_RETENTION_JOB_NAME,
} from './bg3-hub.schema.js';
import {
  AI_SETUP,
  BG3_SETUP,
  BLIZZARD_SETUP,
  CORE_SETUP,
  PELICAN_SETUP,
  VALHEIM_SETUP,
  MINECRAFT_SETUP,
} from './plugin-setup-requirements.js';
import { MINECRAFT_GAME_SLUGS, MINECRAFT_PLUGIN_ID } from './minecraft-hub.constants.js';
import { TWITCH_SETUP } from './plugin-setup-twitch.js';
import { TWITCH_PLUGIN_ID } from './stream-links.schema.js';
import { BG3_SCREENSHOT_CONTRACT_ID } from './companion-bg3-screenshot.schema.js';
import { GG_CORE_CARD_IDS, type GgCoreCardId } from './gg-cards.schema.js';

/** ROK-2187 — install-sheet label of each core "GG <year>" card. */
const GG_CORE_CARD_LABELS: Readonly<Record<GgCoreCardId, string>> = {
  intro: 'GG <year>: the opening card',
  events: 'GG <year>: events signed up, attended and planned',
  'on-time': 'GG <year>: how often you showed up on time',
  rhythm: 'GG <year>: your busiest month and favourite time slot',
  hours: 'GG <year>: hours played',
  'top-games': 'GG <year>: your top games, and the top game each month',
  'new-games': 'GG <year>: new games you tried',
  voice: 'GG <year>: time in event voice channels',
  people: 'GG <year>: who you played with most (only you see names)',
  hubs: 'GG <year>: hubs joined, posts and pictures',
  superlative: 'GG <year>: your superlative',
  summary: 'GG <year>: the summary card you can share',
};

const ggCoreCards = GG_CORE_CARD_IDS.map((id) => ({
  id,
  kind: 'gg-card' as const,
  label: GG_CORE_CARD_LABELS[id],
}));

const core = {
  widgets: [
    { id: 'gm-post', title: 'Leader post', description: 'The latest leader post.', layoutKey: 'bare' },
    { id: 'discord', title: 'Discord channel', description: 'Recent messages from a linked Discord channel.', layoutKey: 'bare' },
    { id: 'schedule', title: 'Schedule', description: 'Repeating sessions.', layoutKey: 'bare' },
    { id: 'events', title: 'Events', description: 'Upcoming and recent events.', layoutKey: 'bare' },
    { id: 'attendance', title: 'Attendance leaderboard', description: 'Who shows up most.', layoutKey: 'bare' },
    { id: 'gallery', title: 'Gallery', description: 'Pictures from this hub — Discord posts and member uploads.', layoutKey: 'plugin' },
    { id: 'session-note', title: 'Before next session', description: 'A shared note and checklist for the next session.', layoutKey: 'plugin' },
    { id: 'steam-achievements', title: 'Achievement race', description: 'Steam achievements per member and the rarest unlocks. Hidden ones stay hidden until you earn them.', layoutKey: 'plugin' },
    { id: 'steam-playtime', title: 'Playtime', description: 'Lifetime Steam hours per member.', layoutKey: 'plugin' },
    // ROK-1175 — member forum: the newest-activity threads on the Overview.
    { id: 'forum-latest', title: 'Latest threads', description: 'The newest forum threads.', layoutKey: 'plugin' },
  ],
  tabs: [
    { id: 'overview', label: 'Overview' },
    { id: 'members', label: 'Members' },
    { id: 'events', label: 'Events' },
    { id: 'resources', label: 'Resources' },
    { id: 'posts', label: 'Posts' },
    { id: 'forum', label: 'Forum' },
  ],
  behaviours: [
    { id: 'game_community', kind: 'hub-kind', label: 'Community hubs for any game' },
    { id: 'event-guild-tagger', kind: 'event-tagger', label: 'Tags events with the hub they belong to' },
    { id: 'event-discussion', kind: 'event-tagger', label: 'Opens a forum thread for each hub-tagged event' },
    // ROK-2272 S7 — scheduling-poll (and, S7b, lineup) Raid Ledger threads.
    { id: 'poll-discussion', kind: 'event-tagger', label: 'Opens a forum thread for each hub-tagged scheduling poll and lineup' },
    // ROK-2272 S4a — Discord-only posts for non-hub events, polls and lineups;
    // ROK-2419/2434 — and for hub ones whose hub has no bound Discord forum
    // (the schema caps a behaviour label at 80 characters).
    { id: 'event-planning.discord-posts', kind: 'event-tagger', label: 'Posts no-hub and unbound-hub events, polls and lineups to event planning' },
    { id: 'hub-media.upload', kind: 'ingest-source', label: 'Members upload pictures to the hub Gallery' },
    // ROK-2208 — the hub Forum ↔ Discord forum channel sync.
    { id: 'hub-forum.discord-sync', kind: 'ingest-source', label: 'Syncs the hub Forum with a Discord forum channel' },
    // ROK-2390 — `@event` in an event thread (web or Discord) pings the roster.
    { id: 'event.roster-ping', kind: 'ingest-source', label: 'Pings everyone signed up when @event is typed or mentioned in an event or scheduling poll thread' },
    { id: 'HubForumDiscordSync_retrySweep', kind: 'scheduled-job', label: 'Retries hub Forum posts that did not reach Discord every 5 minutes' },
    { id: 'HubForumDiscordSync_eventLockSweep', kind: 'scheduled-job', label: 'Closes event, poll and lineup posts in the Discord forum 1 hour after they end' },
    { id: 'SteamAppStatsProcessor_scheduledRefresh', kind: 'scheduled-job', label: 'Refreshes Steam achievements for game hubs every night' },
    { id: 'GgDeliveryCron_tick', kind: 'scheduled-job', label: 'Delivers GG <year>: the announcement, then paced player DMs' },
    // ROK-2284 — paced reminder DMs to guild members who never signed in.
    { id: 'SigninReminderCron_tick', kind: 'scheduled-job', label: 'DMs guild members who have never signed in, every few weeks' },
    ...ggCoreCards,
  ],
  setup: CORE_SETUP,
} satisfies PluginHubManifest;

const valheim = {
  widgets: [
    { id: 'deaths', title: 'Deaths', layoutKey: 'plugin' },
  ],
  tabs: [
    { id: 'characters', label: 'Characters' },
    { id: 'map', label: 'Map' },
    { id: 'materials', label: 'Materials' },
    { id: 'planner', label: 'Planner' },
  ],
  behaviours: [
    { id: 'valheim', kind: 'log-parser', label: 'Reads joins, leaves and deaths from the server log' },
    { id: 'valheim', kind: 'scheduled-job', label: 'Imports characters and the map from the server' },
    { id: 'ValheimClaimSuggestCron_scan', kind: 'scheduled-job', label: 'Suggests character claims to players' },
    { id: 'valheim-death', kind: 'media-subject', label: "Shows one player's death pictures in the Gallery" },
    { id: 'valheim', kind: 'claim-provider', label: 'Lets players claim their Valheim character on the hub' },
    { id: 'valheim-year', kind: 'gg-card', label: 'GG <year>: deaths and skills gained on your Valheim characters' },
  ],
  gameSlugs: ['valheim'],
  setup: VALHEIM_SETUP,
} satisfies PluginHubManifest;

/** ROK-2234 — Minecraft, Java + Bedrock (PLAN-minecraft-hub). No widgets yet. */
const minecraft = {
  widgets: [],
  tabs: [],
  behaviours: [],
  gameSlugs: [...MINECRAFT_GAME_SLUGS],
  setup: MINECRAFT_SETUP,
} satisfies PluginHubManifest;

const pelican = {
  widgets: [
    { id: 'server-hours', title: 'Server hours', layoutKey: 'module' },
    { id: 'recent-arrivals', title: 'Recent arrivals', layoutKey: 'module' },
  ],
  tabs: [{ id: 'quick-play', label: 'Quick Play' }],
  behaviours: [
    { id: 'game_server', kind: 'hub-kind', label: 'Game-server hubs' },
    { id: 'pelican', kind: 'scheduled-job', label: 'Syncs servers and polls their status' },
  ],
  setup: PELICAN_SETUP,
} satisfies PluginHubManifest;

const blizzard = {
  widgets: [
    { id: 'role-composition', title: 'Role composition', layoutKey: 'module' },
    { id: 'members-summary', title: 'Members summary', layoutKey: 'module' },
    // WoW: Forever guild hub widgets (ROK-1905). Ids are saved layout keys
    // (`plugin:blizzard:<id>`) — never rename them.
    { id: 'forever-class-breakdown', title: 'Class breakdown', description: 'How many members play each class.', layoutKey: 'plugin' },
    { id: 'forever-level-progression', title: 'Level progression', description: 'Where the roster’s levels sit and who is at cap.', layoutKey: 'plugin' },
    { id: 'forever-roles', title: 'Role breakdown', description: 'Tanks, healers and DPS ready for dungeons and raids.', layoutKey: 'plugin' },
    { id: 'forever-dungeon-quests', title: 'Dungeon quests', description: 'Who has the quests for upcoming dungeon runs.', layoutKey: 'plugin' },
    // ROK-2212 — Suggested groups (order 43): best 5-character lineup for each of the 3 best dungeons.
    { id: 'forever-suggested-groups', title: 'Suggested groups', description: 'Groups of five that fit a dungeon\'s level range and roles.', layoutKey: 'plugin' },
    { id: 'forever-recent-dings', title: 'Recent dings', description: 'Who levelled up in the last 30 days.', layoutKey: 'plugin' },
    { id: 'forever-professions', title: 'Guild professions', description: 'Who has each profession and their best skill.', layoutKey: 'plugin' },
    { id: 'forever-whos-saved', title: "Who's saved", description: 'Who is saved to which instance, and when it resets.', layoutKey: 'plugin' },
    { id: 'forever-last-seen', title: 'Last seen', description: 'Who was online at the last roster export, and who has been away longest.', layoutKey: 'plugin' },
    { id: 'forever-gear-readiness', title: 'Gear readiness', description: 'Average item level of level-60 mains, and who is missing enchants.', layoutKey: 'plugin' },
    { id: 'forever-raid-progress', title: 'Raid progress', description: 'First kills, kills and wipes per raid boss.', layoutKey: 'plugin' },
    { id: 'forever-ready-check', title: 'Ready for next run', description: 'Whether everyone signed up for the next raid or dungeon meets its level, quests, lockout and item level.', layoutKey: 'plugin' },
    { id: 'forever-guild-text', title: 'Guild message', description: 'The guild Message of the Day and Guild Information, ready to paste in game.', layoutKey: 'plugin' },
    // ROK-2148 — Mailworthy guild contributions (masters, top givers, users).
    { id: 'forever-guild-contributions', title: 'Guild contributions', description: 'Profession masters, top givers of guild-rule mail, and who runs Mailworthy.', layoutKey: 'plugin' },
    // ROK-1927 — the members-only Attunements card (order 90).
    { id: 'forever-attunements', title: 'Attunements', description: 'Who is attuned to each raid, and who is still working through the chain.', layoutKey: 'plugin' },
    // ROK-2151 — the staff non-member claim banner (chrome-less, order 5).
    { id: 'forever-claim-banner', title: 'Claim your character', description: 'Asks staff who are not guild members to claim their character.', layoutKey: 'plugin' },
    // ROK-1789 — the Forever guild Recruitment card (order 14).
    { id: 'forever-recruitment', title: 'Recruitment', description: 'Whether the guild is recruiting, which classes and roles it wants, and where to apply.', layoutKey: 'plugin' },
  ],
  tabs: [
    { id: 'raids', label: 'Raids' },
    // ROK-2216 — the Forever guild Dungeon planner (a `registerHubGameTab` game tab).
    { id: 'dungeon-planner', label: 'Dungeon planner' },
    // ROK-1790 — the guild crafters directory (a `registerHubGameTab` game tab).
    { id: 'crafters', label: 'Crafters' },
    // ROK-1789 Part B — the Forever Progression tab (see-all of Raid progress).
    { id: 'progression', label: 'Progression' },
    { id: 'loot', label: 'Loot', planned: true },
  ],
  behaviours: [
    { id: 'wow_guild', kind: 'hub-kind', label: 'World of Warcraft guild hubs' },
    { id: 'blizzard', kind: 'scheduled-job', label: 'Character sync, guild roster sync and raid data refresh' },
    // ROK-1964: the `wow-ledgerlink` companion contract handler.
    { id: 'wow-ledgerlink', kind: 'ingest-source', label: 'Reads LedgerLink exports the Companion uploads' },
    // ROK-2099: the `wow-addon-errors` companion contract handler (admins read the errors).
    { id: 'wow-addon-errors', kind: 'ingest-source', label: 'Reads addon error logs the Companion uploads' },
    { id: 'WowAddonErrorsRetention_prune', kind: 'scheduled-job', label: 'Deletes addon errors not seen for 90 days' },
    { id: 'blizzard', kind: 'claim-provider', label: 'Lets players claim their character from the guild roster' },
    // ROK-2187 — produced from `api/src/plugins/wow-common/gg/` (this plugin's folder).
    { id: 'wow-levels', kind: 'gg-card', label: 'GG <year>: levels your WoW characters dinged' },
    // ROK-2352 — registered once per WoW slug under this one id.
    { id: 'wow-instance-lfg', kind: 'lfg-grouping', label: 'One LFG group per WoW dungeon or raid, with roles and a character per hand' },
    // ROK-2458 — the guild Message of the Day follows this week's events.
    { id: 'guild-motd-events', kind: 'event-tagger', label: 'Keeps the guild Message of the Day in step with the guild\'s events' },
    { id: 'wow-guild-motd-events-sweep', kind: 'scheduled-job', label: 'Refreshes event-following guild messages every 15 minutes' },
  ],
  // Hub-widget game scope only (web guard W4) — the api manifest's own
  // `gameSlugs` (every WoW variant) is separate and unchanged.
  gameSlugs: ['world-of-warcraft-forever'],
  setup: BLIZZARD_SETUP,
} satisfies PluginHubManifest;

/**
 * ROK-1957 D-16 — Baldur's Gate 3 (`game_community` hubs of a `BG3_GAME_SLUGS` game).
 * Widgets + the Campaign tab: ROK-1958. Mapped below as `bg3`.
 */
export const BG3_HUB_MANIFEST = {
  widgets: [
    { id: 'where-we-are', title: 'Where we are', description: "The party's latest save: area, screenshot and when it was saved.", layoutKey: 'plugin' },
    { id: 'party', title: 'Party', description: 'Who plays which character, their levels and the roles the party covers.', layoutKey: 'plugin' },
    { id: 'session-history', title: 'Session history', description: 'Recent play sessions: when, how long, levels gained and areas visited.', layoutKey: 'plugin' },
  ],
  tabs: [{ id: 'campaign', label: 'Campaign' }],
  behaviours: [
    { id: BG3_INGEST_SOURCE_ID, kind: 'ingest-source', label: "Reads Baldur's Gate 3 saves players upload" },
    { id: BG3_RETENTION_JOB_NAME, kind: 'scheduled-job', label: 'Thins old save history to one save per session' },
    { id: BG3_GALLERY_SOURCE_ID, kind: 'ingest-source', label: 'Copies one save picture per play session into the hub Gallery' },
    { id: BG3_GALLERY_SYNC_JOB_NAME, kind: 'scheduled-job', label: 'Adds new save pictures to the Gallery every 15 minutes' },
    { id: 'bg3-save', kind: 'media-gate', label: 'Hides save pictures while the hub hides spoilers' },
    { id: BG3_SCREENSHOT_CONTRACT_ID, kind: 'ingest-source', label: 'Adds the BG3 screenshots players send from the Companion to the hub Gallery' },
    { id: BG3_SCREENSHOT_CONTRACT_ID, kind: 'media-gate', label: 'Hides Companion screenshots while the hub hides spoilers' },
    { id: 'bg3', kind: 'claim-provider', label: 'Lets players claim their party character' },
  ],
  gameSlugs: [...BG3_GAME_SLUGS],
  setup: BG3_SETUP,
} satisfies PluginHubManifest;

/**
 * ROK-2399 — AI Features: no hub widgets or tabs; it owns the weekly
 * discovery-category generation (`plugins/ai/discovery-categories/`).
 */
const ai = {
  widgets: [],
  tabs: [],
  behaviours: [
    { id: 'DiscoveryCategoriesService_weeklyGenerate', kind: 'scheduled-job', label: 'Suggests new discovery categories with AI every week' },
  ],
  setup: AI_SETUP,
} satisfies PluginHubManifest;

/**
 * ROK-2410 — the Twitch plugin (stream links + live badge). No hub widgets or
 * tabs; its live-poll `scheduled-job` is declared together with the cron.
 */
const twitch = {
  widgets: [],
  tabs: [],
  behaviours: [
    // ROK-2410 — Helix live poll into Redis; emits went-live / went-offline.
    { id: 'TwitchLivePoll_tick', kind: 'scheduled-job', label: 'Checks which players are live on Twitch every 2 minutes' },
    // ROK-2412 / ROK-2415 — went-live listener; posts in the one Stream Announcements channel setting.
    { id: 'stream-announcer', kind: 'ingest-source', label: 'Posts in the Stream Announcements channel when an opted-in player goes live' },
  ],
  setup: TWITCH_SETUP,
} satisfies PluginHubManifest;

/** Every plugin's hub declaration, keyed by plugin slug. */
export const HUB_PLUGIN_MANIFESTS = {
  [CORE_PLUGIN_ID]: core,
  valheim,
  pelican,
  blizzard,
  [BG3_PLUGIN_ID]: BG3_HUB_MANIFEST,
  [MINECRAFT_PLUGIN_ID]: minecraft,
  ai,
  [TWITCH_PLUGIN_ID]: twitch,
} as const satisfies Readonly<Record<string, PluginHubManifest>>;

/** A plugin slug that has a hub declaration. */
export type HubPluginSlug = keyof typeof HUB_PLUGIN_MANIFESTS;

const BY_SLUG: ReadonlyMap<string, PluginHubManifest> = new Map(
  Object.entries(HUB_PLUGIN_MANIFESTS),
);

/** The hub declaration for `slug`, or `undefined` (never an inherited prop). */
export function hubManifestFor(slug: string): PluginHubManifest | undefined {
  return BY_SLUG.get(slug);
}

/**
 * Every problem in a set of declarations, each naming its slug: a list that
 * fails `PluginHubManifestSchema`, or a `bare` widget outside `core` (bare
 * keys are reserved for the core band). `[]` = valid.
 */
export function hubManifestProblems(
  manifests: Readonly<Record<string, PluginHubManifest>>,
): string[] {
  return Object.entries(manifests).flatMap(([slug, manifest]) => {
    const parsed = PluginHubManifestSchema.safeParse(manifest);
    const issues = (parsed.error?.issues ?? []).map(
      (i) => `${slug}: ${i.path.join('.')} ${i.message}`,
    );
    const bare = slug === CORE_PLUGIN_ID ? [] : manifest.widgets
      .filter((w) => w.layoutKey === 'bare')
      .map((w) => `${slug}: widget "${w.id}" uses layoutKey "bare" (core only)`);
    return [...issues, ...bare];
  });
}
