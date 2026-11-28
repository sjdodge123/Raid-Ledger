/**
 * Extension point interfaces that plugins implement to provide
 * game-specific behavior. Core services resolve adapters from
 * the plugin registry at runtime.
 */

import type {
  ExternalCharacterProfile,
  ExternalInferredSpecialization,
  ExternalCharacterEquipment,
  ExternalCharacterProfessions,
  ExternalCharacterQuests,
  ExternalRealm,
  ExternalContentInstance,
  ExternalContentInstanceDetail,
  CronJobDefinition,
} from './extension-types';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type {
  CharacterEquipmentDto,
  CharacterLockoutsDto,
  CreateCharacterDto,
  ForeverTalentsDto,
  GameServerCalendarItemDto,
  GameServerStatusDto,
  UpdateCharacterDto,
  GuildKind,
  GuildPage,
  HubClaimCandidate,
  HubClaimOptionsKind,
  HubClaimResult,
  GuildRaidsDto,
  LadderRole,
  UserRole,
} from '@raid-ledger/contract';
import type * as schema from '../../drizzle/schema';
import type { GamePresenceEvent } from '../pelican/presence/presence-events';
import type { CharacterExternalImportHooks } from './character-external-import.types';

/** The character fields a display-equipment resolver may read (ROK-1727). */
export interface DisplayEquipmentRow {
  id: string;
  gameVariant: string | null;
  /** The stored (Armory) equipment, as mapped onto the DTO. */
  equipment: CharacterEquipmentDto | null;
}

/** The character fields a display-talents resolver may read (ROK-1744). */
export interface DisplayTalentsRow {
  id: string;
  gameVariant: string | null;
  /** The stored (Armory) talents jsonb. */
  talents: unknown;
  lastSyncedAt: string | null;
}

/** The character fields a display-lockouts resolver may read (ROK-1743). */
export interface DisplayLockoutsRow {
  id: string;
  gameVariant: string | null;
}

/** Provides character data fetch + sync capabilities for a game */
export interface CharacterSyncAdapter {
  readonly gameSlugs: string[];
  resolveGameSlugs(gameVariant?: string): string[];
  fetchProfile(
    name: string,
    realm: string | null,
    region: string,
    gameVariant?: string,
  ): Promise<ExternalCharacterProfile>;
  fetchSpecialization(
    name: string,
    realm: string | null,
    region: string,
    characterClass: string,
    gameVariant?: string,
  ): Promise<ExternalInferredSpecialization>;
  /** `null` = the fetch failed; leave the stored `equipment` alone. */
  fetchEquipment(
    name: string,
    realm: string | null,
    region: string,
    gameVariant?: string,
  ): Promise<ExternalCharacterEquipment | null>;
  fetchProfessions?(
    name: string,
    realm: string | null,
    region: string,
    gameVariant?: string | null,
  ): Promise<ExternalCharacterProfessions | null>;
  /**
   * ROK-2109: completed quest ids (Forever only). `null` = leave the stored
   * `armory_quests` alone (skip, 404, non-OK, parse failure).
   */
  fetchQuests?(
    name: string,
    realm: string | null,
    region: string,
    gameVariant?: string | null,
  ): Promise<ExternalCharacterQuests | null>;
  /**
   * Equipment to DISPLAY on the public character detail (ROK-1727, D1):
   * lets a plugin substitute data from a table it owns. `undefined` = no
   * opinion (keep the stored equipment). Read-only; never persisted.
   */
  resolveDisplayEquipment?(
    row: DisplayEquipmentRow,
  ): Promise<CharacterEquipmentDto | null | undefined>;
  /** ROK-1744: displayed talents override; undefined = keep the stored value. */
  resolveDisplayTalents?(
    row: DisplayTalentsRow,
  ): Promise<ForeverTalentsDto | null | undefined>;
  /** ROK-1743: saved instances to display; undefined = no lockouts key. */
  resolveDisplayLockouts?(
    row: DisplayLockoutsRow,
  ): Promise<CharacterLockoutsDto | undefined>;
}

/** Provides game content data (realms, instances) */
export interface ContentProvider {
  readonly gameSlugs: string[];
  fetchRealms(region: string, gameVariant?: string): Promise<ExternalRealm[]>;
  fetchInstances(
    region: string,
    gameVariant?: string,
  ): Promise<ExternalContentInstance[]>;
  fetchInstanceDetail(
    instanceId: number,
    region: string,
    gameVariant?: string,
  ): Promise<ExternalContentInstanceDetail | null>;
}

/**
 * @deprecated Use {@link DataEnricher} instead (ROK-269).
 * Enriches event data with game-specific information (no core consumer yet).
 */
export interface EventEnricher {
  readonly gameSlugs: string[];
  enrichEvent(event: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/**
 * Extension point for plugins that fetch supplementary character or event data
 * from third-party APIs (Raider.IO M+ scores, WarcraftLogs parses, etc.).
 * Unlike CharacterSyncAdapter (which owns the import/refresh lifecycle),
 * enrichers layer additional data onto existing characters/events.
 *
 * Results are cached in the `enrichments` table — enrichers do NOT run on page load.
 * They execute via BullMQ background jobs (scheduled or on manual refresh).
 *
 * Multiple enrichers can register for the same game slug (ROK-269).
 */
export interface DataEnricher {
  /** Unique enricher identifier, e.g. 'raider-io', 'warcraftlogs' */
  readonly key: string;
  /** Which games this enricher applies to */
  readonly gameSlugs: string[];
  /** Optional refresh interval in milliseconds (defaults to 24h) */
  readonly refreshIntervalMs?: number;
  /** Enrich a character with supplementary data */
  enrichCharacter?(
    character: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** Enrich an event with supplementary data */
  enrichEvent?(
    event: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
}

/** Formalizes plugin settings management */
export interface SettingsProvider {
  readonly settingKeys: string[];
  validateSetting?(key: string, value: string): boolean;
  onSettingChanged?(key: string, value: string): void | Promise<void>;
}

/** Provides cron job definitions for a plugin */
export interface CronRegistrar {
  getCronJobs(): CronJobDefinition[];
}

/** Describes a login method surfaced to the frontend */
export interface LoginMethod {
  key: string;
  label: string;
  icon?: string;
  loginPath: string;
  /** Hex color for the provider button (e.g. '#5865F2') */
  color?: string;
  /** ROK-2371: top-level button vs "Try another way" (absent = primary). */
  placement?: 'primary' | 'alternate';
}

/** Pluggable authentication strategy provided by a plugin */
export interface AuthProvider {
  readonly providerKey: string;
  getLoginMethod(): LoginMethod;
  isConfigured(): boolean | Promise<boolean>;
}

/** A db or transaction handle, as handed to a CharacterIdentityProvider. */
export type IdentityDb = PostgresJsDatabase<typeof schema>;

/** Plugin-owned identity rules for MANUAL characters of a game (ROK-1733). */
export interface CharacterIdentityProvider extends CharacterExternalImportHooks {
  readonly gameSlugs: string[];
  /** Owning plugin id — core skips the provider while that plugin is inactive. */
  readonly pluginSlug: string;
  /** Validate + normalize a create DTO (throws 400). */
  prepareCreate(
    game: { slug: string },
    dto: CreateCharacterDto,
  ): CreateCharacterDto;
  /** Validate + normalize an update; may run its own claim check (throws 400/409). */
  prepareUpdate(
    db: IdentityDb,
    userId: number,
    game: { slug: string },
    character: { id: string; gameId: number; region: string | null },
    dto: UpdateCharacterDto,
  ): Promise<UpdateCharacterDto>;
  /** Cross-player claim check for a realm-less character, inside the create tx (throws 409). */
  checkClaim(
    tx: IdentityDb,
    args: { gameId: number; userId: number; name: string; region: string },
  ): Promise<void>;
  /** Map a lost race on the core ruleset-identity index to a 409; return to let the caller continue. */
  rethrowIdentityViolation(
    error: unknown,
    name: string,
    region: string | null | undefined,
  ): void;
}

/** A plugin that knows about game servers (any hosting panel) — ROK-268. Core never imports a provider. */
export interface GameServerProvider {
  /** Owning plugin id — core skips the provider while that plugin is inactive. */
  readonly pluginSlug: string;
  /** Human label stamped onto every item/status, e.g. the panel's display name. */
  readonly providerLabel: string;
  /** Windows + markers overlapping [from, to). `gameIds` undefined = all mapped games. */
  getCalendarItems(
    range: { from: Date; to: Date },
    gameIds?: number[],
  ): Promise<GameServerCalendarItemDto[]>;
  /** Current state per mapped server. `gameIds` undefined = all mapped games. */
  getStatuses(gameIds?: number[]): Promise<GameServerStatusDto[]>;
}

/** Multi-adapter key every game-server provider registers under (providers are not per-game). */
export const GAME_SERVER_PROVIDER_KEY = '*';

/**
 * ROK-1800: a game plugin's console-line parser, keyed by game slug. The
 * hosting-panel plugin pipes each line to it and never imports the game
 * plugin. `parse` must never return or retain the raw (secret-bearing) line.
 */
export interface GameLogParser {
  /** Owning plugin id — callers skip the parser while that plugin is inactive. */
  readonly pluginSlug: string;
  parse(line: string): GamePresenceEvent | null;
  /**
   * ROK-2233: optional. Present ⇒ the host parses each server's lines through
   * its own session from this factory instead of `parse` (see below).
   */
  createSession?(): GameLogParserSession;
}

/**
 * ROK-2233: a parser's per-server memory, for a game whose line can only be
 * read with an earlier one (Java Minecraft's `left the game` names a player
 * whose UUID came on an earlier `UUID of player … is …` line; Enshrouded's
 * ROK-1986 will use it too). The host opens one session per server console
 * and swaps in a fresh one on every NEW socket connection (start or reconnect
 * after a drop — the log replay that follows rebuilds it), on a stopped
 * status, and after a `server-ready` or `server-stopping` event. The ~6-min
 * token refresh on the same socket keeps the session: its replay holds only
 * the last ~150 lines, so it may no longer contain what built the state. Same
 * rule as `parse`: keep derived fields only, never a raw line.
 */
export interface GameLogParserSession {
  parse(line: string): GamePresenceEvent | null;
}

/**
 * ROK-1787: a plugin that owns guilds decides who may tag an event to one.
 * Core never imports the guild plugin; it resolves this adapter instead.
 */
export interface EventGuildTagger {
  /**
   * Owning plugin id — core treats tagging as unavailable while inactive.
   * `null` = core-owned (ROK-1831: the kind-agnostic hub tagger), always on.
   */
  readonly pluginSlug: string | null;
  /** Throws (400 unknown guild / wrong game, 403 not an editor) to refuse. */
  assertCanTag(
    actor: { id: number; role: UserRole },
    guildId: number,
    gameId: number | null,
  ): Promise<void>;
}

/** Single-adapter key the event guild tagger registers under. */
export const EVENT_GUILD_TAGGER_KEY = '*';

/**
 * ROK-1830: the plugin that owns a hub kind (e.g. `wow_guild`) answers the
 * membership + ladder questions core cannot. Keyed by kind; core resolves it
 * through `HubKindRegistry` (`api/src/guilds/`) and never imports the plugin.
 */
export interface HubKindAdapter {
  readonly kind: GuildKind;
  /** Owning plugin id — core refuses the kind (403) while it is inactive. */
  readonly pluginSlug: string;
  isMember(userId: number, groupId: number): Promise<boolean>;
  /** The D5-A ladder role, staff ⇒ leader included. */
  resolveLadder(
    actor: { id: number; role: UserRole },
    groupId: number,
  ): Promise<LadderRole>;
  /**
   * ROK-1832 D8: every user who is a live member of the group — the set form
   * of `isMember`, so group-scoped fan-out can never drift from the gate.
   */
  memberUserIds(groupId: number): Promise<number[]>;
  /** Ids of the groups of this kind the user is a live member of. */
  memberGroupIds(userId: number): Promise<number[]>;
  /**
   * ROK-2132 Ruling 2: ids of the groups of this kind the `/hubs` directory
   * lists to a non-member (`viewer: 'not-member'`) — e.g. a WoW: Forever
   * guild they can join by claiming a roster character. Optional; omitted ⇒
   * the kind stays members-only for non-staff.
   */
  visitorVisibleGroupIds?(userId: number): Promise<number[]>;
  /** Rank index → rank name for rank-based editor grants (empty if none). */
  rankNames(groupId: number): Promise<Map<number, string | null>>;
  /** Is this member-row id a live member of the group (member grants)? */
  isLiveMember(groupId: number, memberId: number): Promise<boolean>;
  /** ROK-1831: the hub page for this kind (403 non-viewer, 404 missing). */
  page(
    actor: { id: number; role: UserRole },
    groupId: number,
  ): Promise<GuildPage>;
  /** ROK-1831: the Raids tab + Overview widgets for this kind. */
  raids(
    actor: { id: number; role: UserRole },
    groupId: number,
  ): Promise<GuildRaidsDto>;
  /**
   * ROK-1831: the viewer's best rank per group for `GET guilds/mine`, keyed by
   * group id. Optional — a kind without ranks omits it (both fields null).
   */
  mineRanks?(
    userId: number,
    groupIds: number[],
  ): Promise<Map<number, HubMineRank>>;
  /**
   * ROK-1794: per-grant status for the Editors panel, keyed by grant id —
   * the SAME predicate the ladder applies. Optional; omitted ⇒ no status.
   */
  editorStatus?(
    groupId: number,
    grants: HubEditorGrant[],
  ): Promise<Map<number, HubEditorStatus>>;
  /**
   * ROK-1950 D5: the group's external source name — what a rename reset goes
   * back to (a server hub's Pelican server name, ≤64 chars). Optional; an
   * omitted hook or `null` means "no source", so the kind cannot reset.
   */
  sourceName?(groupId: number): Promise<string | null>;
  /**
   * ROK-1814 (operator ruling 2026-10-30): the user holds the group's top
   * in-game rank (a WoW guild's rank 0, the GM) — the crest edit right only,
   * no other Leader meaning. Optional; omitted ⇒ false.
   */
  holdsTopRank?(userId: number, groupId: number): Promise<boolean>;
}

/** ROK-1794: one `guild_editors` row as `HubKindAdapter.editorStatus` reads it. */
export interface HubEditorGrant {
  id: number;
  kind: string;
  guildMemberId: number | null;
}

/** ROK-1794: does the grant confer rights now, and to which RL account. */
export interface HubEditorStatus {
  effective: boolean;
  linkedUsername: string | null;
}

/** ROK-1831: one row of `HubKindAdapter.mineRanks`. */
export interface HubMineRank {
  rankIndex: number | null;
  rankName: string | null;
}

/** ROK-2153: the hub a claim provider is asked about (guild ⨝ game). */
export interface HubClaimHubRef {
  id: number;
  kind: GuildKind;
  gameSlug: string | null;
  gameIgdbId: number | null;
}

/** ROK-2153: who is asking, about which hub, and whether core sees them as a member. */
export interface HubClaimContext {
  actor: { id: number; role: UserRole };
  hub: HubClaimHubRef;
  viewerIsMember: boolean;
}

/** ROK-2153: a provider's raw status — core caps, ranks (`suggested`) and validates it. */
export interface HubClaimProviderStatus {
  viewerHasClaim: boolean;
  unclaimedCount: number;
  candidates: HubClaimCandidate[];
  claimOptions: HubClaimOptionsKind;
  /**
   * ROK-2153 N4: the provider's dismissal round (BG3: the active campaign,
   * e.g. `campaign-12`). A prompt dismissal hides the prompt only within the
   * same round. Omit for "dismissed once per hub, permanently".
   */
  dismissScope?: string;
}

/** ROK-2362 #10: a claim provider's hub welcome copy (see `HubClaimProvider.welcome`). */
export interface HubWelcomeCopy {
  description(hubName: string): string;
  claimHint: string;
}

/**
 * ROK-2153: one "claim your character" provider per plugin, keyed by plugin
 * slug under `EXTENSION_POINTS.HUB_CLAIM_PROVIDER`. Core serves
 * `guilds/:id/claim` through the single active provider whose `supports` is
 * true. Providers throw `HubClaimError(code)` (`api/src/guilds/claim/`).
 */
export interface HubClaimProvider {
  readonly pluginSlug: string;
  /**
   * ROK-2362 #10: the hub welcome embed's copy for the hubs this provider
   * serves. Omit it and those hubs get no welcome; a provider of an inactive
   * plugin is hidden, so its hubs get none either.
   */
  readonly welcome?: HubWelcomeCopy;
  supports(hub: HubClaimHubRef): boolean;
  status(ctx: HubClaimContext): Promise<HubClaimProviderStatus>;
  claim(
    ctx: HubClaimContext,
    candidateId: string,
    options: Record<string, unknown> | undefined,
  ): Promise<HubClaimResult>;
}

/**
 * ROK-2259 — `GameActivityAttributionAdapter` lives in its own file to keep
 * this one under the max-lines cap; re-exported so importers are unchanged.
 */
export type { GameActivityAttributionAdapter } from './game-activity-attribution.adapter';
/** ROK-2352 — the `lfg-grouping` adapter, in its own file for the same reason. */
export type {
  LfgGroupDescriptor,
  LfgGroupingAdapter,
  LfgLockInPatch,
} from './lfg-grouping.adapter';

/** Well-known extension point identifiers */
export const EXTENSION_POINTS = {
  CHARACTER_SYNC: 'character-sync',
  CONTENT_PROVIDER: 'content-provider',
  EVENT_ENRICHER: 'event-enricher',
  DATA_ENRICHER: 'data-enricher',
  SETTINGS_PROVIDER: 'settings-provider',
  CRON_REGISTRAR: 'cron-registrar',
  AUTH_PROVIDER: 'auth-provider',
  CHARACTER_IDENTITY: 'character-identity',
  GAME_SERVER_PROVIDER: 'game-server-provider',
  EVENT_GUILD_TAGGER: 'event-guild-tagger',
  GAME_LOG_PARSER: 'game-log-parser',
  HUB_KIND: 'hub-kind',
  HUB_CLAIM_PROVIDER: 'hub-claim-provider',
  GAME_ACTIVITY_ATTRIBUTION: 'game-activity-attribution',
  /** ROK-2352 — splits a game's LFG into groups; keyed by game slug. */
  LFG_GROUPING: 'lfg-grouping',
} as const;

/**
 * ROK-1969 D5 — the points that exist for a hub kind or a game. Registering
 * an adapter on one needs `ownerPluginId` (type overload + runtime check).
 */
export const HUB_EXTENSION_POINTS = [
  EXTENSION_POINTS.HUB_KIND,
  EXTENSION_POINTS.EVENT_GUILD_TAGGER,
  EXTENSION_POINTS.GAME_LOG_PARSER,
  EXTENSION_POINTS.CRON_REGISTRAR,
  EXTENSION_POINTS.HUB_CLAIM_PROVIDER,
  EXTENSION_POINTS.LFG_GROUPING,
] as const;

/** One of {@link HUB_EXTENSION_POINTS}. */
export type HubExtensionPoint = (typeof HUB_EXTENSION_POINTS)[number];
