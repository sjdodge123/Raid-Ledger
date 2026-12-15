import { z } from 'zod';

export const HealthCheckSchema = z.object({
    status: z.string(),
    timestamp: z.string()
});

export type HealthCheckDto = z.infer<typeof HealthCheckSchema>;

// Games / IGDB
export * from './games.schema.js';

// Game Registry (multi-game support)
export * from './game-registry.schema.js';

// Events
export * from './events.schema.js';
export * from './event-report-link.schema.js';

// Signups
export * from './signups.schema.js';

// Characters
export * from './characters.schema.js';

// Character saved instances (ROK-1743)
export * from './character-lockouts.schema.js';

// Availability
export * from './availability.schema.js';

// Roster Availability (heatmap)
export * from './roster-availability.schema.js';

// Taste Profile (ROK-948)
export * from './taste-profile.schema.js';

// Game Taste Vectors (ROK-1082)
export * from './game-taste.schema.js';

// Roster Assignments (ROK-114)
export * from './roster.schema.js';

// Public (anonymous-viewer) roster projections (ROK-1629)
export * from './roster-public.schema.js';
export * from './public-identity.schema.js';

// System Status (ROK-175)
export * from './system.schema.js';
export * from './setup-claim.schema.js';

// Users (ROK-181)
export * from './users.schema.js';

// User Preferences (ROK-195)
export * from './preferences.schema.js';

// Game Time Templates (ROK-189)
export * from './game-time.schema.js';
// Calendar Sync connections, overview + admin kill switch (ROK-1591)
export * from './calendar-sync.schema.js';
export * from './calendar-sync-admin.schema.js';

// Admin (ROK-193)
export * from './admin.schema.js';

// Event Templates
export * from './templates.schema.js';

// Blizzard Instance Data
export * from './blizzard.schema.js';
export * from './blizzard-bnet-account-probe.schema.js';

// Plugins (ROK-236)
export * from './plugins.schema.js';
// Plugin-owned hub widgets/tabs/behaviours + the Core plugin (ROK-1969).
export * from './plugin-hub-manifest.schema.js';
export * from './plugin-hub-manifests.js';
export * from './plugin-setup.schema.js';
// Pelican game-server panel plugin (ROK-121)
export * from './pelican.schema.js';
export * from './pelican-servers.schema.js';

// Game servers (ROK-268)
export * from './game-servers.schema.js';

// Feedback (ROK-186)
export * from './feedback.schema.js';

// PUG Slots (ROK-262)
export * from './pug.schema.js';

// Admin Onboarding Wizard (ROK-204)
export * from './onboarding.schema.js';

// Version & Update Check (ROK-294)
export * from './version.schema.js';

// Discord Bot (ROK-117)
export * from './discord-bot.schema.js';

// Channel Bindings (ROK-348)
export * from './channel-bindings.schema.js';
export * from './channel-lifecycle.schema.js';

// Bot invite URL + LFG forum board settings (ROK-1471)
export * from './discord-bot-invite.schema.js';
export * from './weekly-digest-settings.schema.js';

// Read-only Discord thread mirror (ROK-1483)
export * from './discord-threads.schema.js';

// Auth (ROK-389)
export * from './auth.schema.js';
export * from './auth-identities.schema.js';

// Backups
export * from './backup.schema.js';

// Event Plans (ROK-392)
export * from './event-plans.schema.js';

// Dungeon Quests (ROK-245)
export * from './dungeon-quests.schema.js';
// Character page quest tracking — WoW: Forever addon snapshot (ROK-1745)
export * from './character-quests.schema.js';

// Boss Encounters & Loot (ROK-244)
export * from './boss-encounters.schema.js';
// Wowhead item tooltip (ROK-2176)
export * from './wow-item-tooltip.schema.js';

// Quest Progress (ROK-246)
export * from './quest-progress.schema.js';

// Ad-Hoc Events (ROK-293)
export * from './ad-hoc-events.schema.js';

// Voice Attendance (ROK-490)
export * from './voice-attendance.schema.js';

// Event Analytics (ROK-491)
export * from './event-analytics.schema.js';

// Steam Integration (ROK-417)
export * from './steam.schema.js';
export * from './steam-app-stats.schema.js';

// ITAD Integration (ROK-772)
export * from './itad.schema.js';

// Container Logs (ROK-681)
export * from './logs.schema.js';

// Event Series (ROK-429)
export * from './event-series.schema.js';

// Series Signup (ROK-1728)
export * from './series-signups.schema.js';

// AI Features (ROK-542)
export * from './ai.schema.js';

// Community Lineup (ROK-933)
export * from './lineup.schema.js';

// Community Lineup Matches — Decided View (ROK-937)
export * from './lineup-matches.schema.js';

// Voter-Cohort Lineup Memory (ROK-1309)
export * from './lineup-cohort-memory.schema.js';

// Lineup Scheduling Poll (ROK-965)
export * from './lineup-scheduling.schema.js';

// Community Lineup Participants roster (ROK-1346)
export * from './lineup-participants.schema.js';

// Activity Log (ROK-930)
export * from './activity-log.schema.js';

// Standalone Scheduling Poll (ROK-977)
export * from './standalone-poll.schema.js';

// AI Nomination Suggestions (ROK-931)
export * from './lineup-ai-suggestions.schema.js';

// Dynamic Discovery Categories (ROK-567)
export * from './discovery-categories.schema.js';

// Community Insights (ROK-1099)
export * from './community-insights.schema.js';

// Community Lineup Realtime WS Events (ROK-1118)
export * from './lineups/index.js';

// Games lookup by name (ROK-1295)
export * from './games-lookup-by-name.schema.js';

// LFG Intents (ROK-1451)
export * from './lfg.schema.js';
// ROK-2352 — LFG group keys, the group list and the WoW instance-LFG detail.
export * from './lfg-groups.schema.js';
export * from './lfg-group-list.schema.js';
export * from './wow-lfg.schema.js';

// Channel-binding copy shared by the /bind reply and the admin form (ROK-1462)
export * from './binding-copy.js';

// LFG group sentence shared by the web chips and the Discord board title (ROK-1505)
export * from './lfg-copy.js';

// Lineup tie hold + readiness card (ROK-1374)
export * from './lineup-tie.schema.js';

// Starred ballot — the single top pick (ROK-1474)
export * from './lineup-star.schema.js';
// Lineup → LFG bridge offers (ROK-1457)
export * from './lfg-bridge.schema.js';

// One slot order across web, Discord and lock-in (ROK-1548)
export * from './scheduling-slot-order.js';

// Relay hub v1 wire shapes: envelope, instance lifecycle, crosswalk (ROK-1667)
export * from './relay/index.js';
// Game-name identity helpers shared by api and the relay hub (ROK-1668)
export * from './game-identity/index.js';

// WoW: Forever addon import string — payload envelope + import API (ROK-1724).
// Keep AFTER characters/blizzard: these files import the Forever schemas back
// through this barrel.
export * from './wow-addon-export.schema.js';
export * from './wow-addon-import.schema.js';
// Mailworthy → LedgerLink guild contributions (ROK-2148).
export * from './wow-addon-mailworthy.schema.js';
// Installed addons on the LedgerLink char export (ROK-2147).
export * from './wow-addon-installed.schema.js';
// LedgerLink v2 (ROK-2184): `loot` section + the `!RL2!` envelope.
export * from './wow-addon-loot.schema.js';
export * from './wow-addon-v2.schema.js';
export * from './wow-guild-contributions.schema.js';
export * from './wow-forever-realm-rulesets.schema.js';
// WoW: Forever classic quest import run report (ROK-2143).
export * from './forever-quest-import.schema.js';
export * from './ledgerlink-json-schema.js';

// RL Valheim Link mod push messages — wire contract v1 (ROK-1829).
export * from './valheim-link-common.schema.js';
export * from './valheim-link-character.schema.js';
export * from './valheim-link-map.schema.js';
export * from './valheim-link-items.schema.js';
export * from './valheim-link-containers.schema.js';
export * from './valheim-link-recipes-processing.schema.js';
export * from './valheim-link-recipes.schema.js';
export * from './valheim-link-portals.schema.js';
export * from './valheim-link-message.schema.js';
export * from './valheim-link-admin.schema.js';
export * from './valheim-armory.schema.js';
export * from './valheim-materials.schema.js';
export * from './valheim-recipes.schema.js';
// Planner source picker (ROK-1860).
export * from './valheim-recipes-sources.schema.js';
// Hub Deaths widget + death-pin layer (ROK-1930).
export * from './valheim-deaths.schema.js';
// Map tab cross-player pin layer (ROK-1943).
export * from './valheim-server-pins.schema.js';
// Map tab scanned-portal layer read (ROK-1946).
export * from './valheim-server-portals.schema.js';

// Companion desktop app push messages — envelope + bg3-save v1 (ROK-1954).
export * from './companion-common.schema.js';
export * from './companion-envelope.schema.js';
export * from './companion-ingest-api.schema.js';
export * from './companion-bg3-save.schema.js';
export * from './companion-bg3-save-raw.schema.js';
export * from './companion-bg3-save-normalise.js';
export * from './companion-bg3-screenshot.schema.js';
// Companion `wow-ledgerlink` v1 — wraps a LedgerLink v1 export string (ROK-1964).
export * from './companion-wow-ledgerlink.schema.js';
export * from './companion-wow-addon-errors.schema.js';
export * from './wow-addon-errors-admin.schema.js';
export * from './companion-registry.js';
export * from './companion-install.js';
export * from './companion-bg3-display.js';
export * from './companion-json-schema.js';
// Companion dev bridge v1 — LAN developer side channel + probe grammar (ROK-2055).
export * from './companion-dev-bridge.schema.js';
export * from './companion-dev-bridge-allowlist.js';
export * from './companion-dev-bridge-endpoints.schema.js';
export * from './companion-dev-bridge-events.schema.js';
export * from './companion-dev-bridge-queue.schema.js';
export * from './companion-dev-bridge-snapshot.schema.js';
export * from './companion-dev-bridge-bg3.schema.js';
export * from './companion-dev-bridge-bg3-catalogue-report.schema.js';
export * from './companion-dev-bridge-bg3-catalogue.schema.js';
export * from './companion-dev-bridge-bg3-redaction.js';
export * from './companion-dev-bridge-json-schema.js';
export * from './companion-ledgerlink-inbox.schema.js';
export * from './companion-ledgerlink-inbox-sha256.js';
export * from './companion-ledgerlink-inbox-lua.js';
export * from './companion-ledgerlink-inbox-json-schema.js';
// BG3 plugin hub shapes — campaigns, snapshot, sessions, claims (ROK-1957).
export * from './bg3-hub.schema.js';
// BG3 display labels for raw save ids — shared by web + api (ROK-1958 D-7, moved ROK-2153 S6).
export * from './bg3-labels.js';
// Minecraft plugin identity + edition helper (ROK-2234).
export * from './minecraft-hub.constants.js';

// ROK-2387 — linked Discord name beside hub character names.
export * from './owner-discord-name.schema.js';

// Guild page /guilds/:id — read shapes + editor delegation (ROK-1785).
export * from './guilds.schema.js';
export * from './guild-crest.schema.js';
// Forever guild roster from the Blizzard API (ROK-1928).
export * from './guild-blizzard-roster.schema.js';
export * from './hub-welcome.schema.js';
export * from './valheim-claim-status.schema.js';
export * from './community-hubs.schema.js';
// Hub rename — PATCH /guilds/:id/name (ROK-1950).
export * from './hub-rename.schema.js';
export * from './hub-invite.schema.js';
// Guild page S3 raids payload (ROK-1787).
export * from './guild-raids.schema.js';
export * from './hub-facts.schema.js';
export * from './wow-roster-insights.schema.js';
export * from './wow-roster-gear.schema.js';
export * from './wow-roster-raid-progress.schema.js';
export * from './wow-roster-attunements.schema.js';
export * from './wow-character-attunements.schema.js';
export * from './wow-recent-dings.schema.js';
export * from './wow-event-quest-readiness.schema.js';
export * from './wow-dungeon-plan.schema.js';
export * from './wow-suggested-groups.schema.js';
export * from './wow-event-raid-readiness.schema.js';
// ROK-2128: Add character → Guild roster pick list + admin Change owner.
export * from './wow-roster-claim.schema.js';
// ROK-2132: WoW: Forever guild join gate (HUB_NOT_MEMBER + gate summary).
export * from './wow-guild-join-gate.schema.js';
export * from './wow-roster-member-character.schema.js';

// Pinned "Join Raid Ledger" Discord post — admin shapes (ROK-1740).
export * from './discord-join-post.schema.js';

// Guild page content — GM post, rules, links, recommended addons (ROK-1786).
export * from './guild-content.schema.js';
export * from './hub-posts.schema.js';
export * from './hub-forum.schema.js';
export * from './hub-forum-discord.schema.js';
// @event roster ping outcome on an event discussion reply (ROK-2390).
export * from './event-roster-ping.schema.js';
export * from './event-discussion.schema.js';
export * from './subject-discussion.schema.js';
export * from './event-planning-forum.schema.js';
export * from './hub-session-note.schema.js';
// WoW: Forever guild MOTD + Guild Information (ROK-2136).
export * from './guild-ingame-text.schema.js';
// WoW: Forever guild recruitment — switch, per-class rows, apply URL (ROK-1789).
export * from './guild-recruitment.schema.js';
// WoW guild opt-in public visitor card (ROK-1813).
export * from './guild-public-card.schema.js';
// WoW: Forever guild Progression tab — per-instance bosses + activity feed (ROK-1789 Part B).
export * from './wow-guild-progression.schema.js';
export * from './hub-taggable.schema.js';
export * from './hub-post-markdown.js';
export * from './guild-discord.schema.js';

// Guild hub onboarding prompts — server-side per-user dismissals (ROK-1830 S5).
export * from './hub-onboarding.schema.js';
// One claim path for every hub — candidates, claim request/result, error codes (ROK-2153).
export * from './hub-claim.schema.js';
// Game-server community hub — join, Quick Play list, hide (ROK-1831).
export * from './hub-server.schema.js';
// Hub media store + Gallery widget — pictures with a source kind (ROK-1942).
export * from './hub-media.schema.js';
export * from './hub-media-channel.schema.js';

// Auto-maintained per-game Discord @role (ROK-1767).
export * from './discord-game-role.schema.js';
// Per-game notification mute — the game-page bell (ROK-1797).
export * from './game-notification-mutes.schema.js';
export * from './hub-notification-mutes.schema.js';
// Hub Overview arrange mode — saved widget layout (ROK-1918).
export * from './hub-widget-prefs.schema.js';
// Companion device tokens — RFC 8628 link flow + Devices API (ROK-1955).
export * from './companion-devices.schema.js';
// Backup-export tokens — revocable rlbx_ bearer for clone scripts (ROK-2263).
export * from './backup-export-token.schema.js';
// GG <year> — yearly personalised story snapshot, cards, share + admin DTOs (ROK-2187).
export * from './gg-cards.schema.js';
export * from './gg.schema.js';
export * from './event-invite-characters.schema.js';
// Sign-in reminder DM settings (ROK-2284).
export * from './signin-reminder.schema.js';
// Streaming links on profiles + Twitch live badge (ROK-2410).
export * from './stream-links.schema.js';
export * from './twitch-link.schema.js';
// Go-live announcement opt-in (ROK-2412).
export * from './stream-announce.schema.js';
// Signed Discord avatar proxy fragment for member DTOs (ROK-2420).
export * from './member-identity.schema.js';
