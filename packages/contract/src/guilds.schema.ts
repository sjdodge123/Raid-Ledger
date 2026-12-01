import { z } from "zod";
import { OwnerDiscordNameSchema } from "./owner-discord-name.schema.js";
import { CharacterRoleSchema } from "./characters.schema.js";
import { GameServerStateSchema } from "./game-servers.schema.js";
import {
  GuildBlizzardRosterSchema,
  GuildBlizzardSummarySchema,
} from "./guild-blizzard-roster.schema.js";
import { GuildCrestSchema } from "./guild-crest.schema.js";
import {
  HubAutoMembershipModeSchema,
  HubJoinSourceSchema,
} from "./hub-invite.schema.js";
import { HubWidgetPrefsSchema } from "./hub-widget-prefs.schema.js";

/**
 * ROK-1785 (S1 of ROK-1781): guild page `/guilds/:id` — read shapes and the
 * editor-delegation mutations. WoW-plugin owned (`/plugins/wow/guilds`).
 * Not part of the LedgerLink wire format (`ledgerlink/v1/`).
 */

const id = z.number().int().positive();
const isoDate = z.iso.datetime({ offset: true });

/**
 * ROK-1830 — what kind of group a hub is: a WoW guild (`guilds.kind` default
 * `wow_guild`), a game-server hub (`game_server`, ROK-1831) or a game community
 * hub with no server and no guild (`game_community`, ROK-1870 — members
 * propose it, an admin approves it, anyone in the Discord guild can Join).
 */
export const GUILD_KINDS = [
  "wow_guild",
  "game_server",
  "game_community",
] as const;
export const GuildKindSchema = z.enum(GUILD_KINDS);
export type GuildKind = z.infer<typeof GuildKindSchema>;

/** ROK-1870 — a community hub's life: proposed → active → archived. */
export const HUB_STATUSES = ["proposed", "active", "archived"] as const;
export const HubStatusSchema = z.enum(HUB_STATUSES);
export type HubStatus = z.infer<typeof HubStatusSchema>;

/**
 * ROK-1830 D5-A — the hub permission ladder, highest first. `canEdit` is
 * leader|officer and `canManageEditors` is leader; both stay on the viewer
 * object so existing clients keep working.
 */
export const LADDER_ROLES = ["leader", "officer", "member", "visitor"] as const;
export const LadderRoleSchema = z.enum(LADDER_ROLES);
export type LadderRole = z.infer<typeof LadderRoleSchema>;

/** What the viewer may do on one guild (computed live per request). */
export const GuildViewerAccessSchema = z
  .object({
    role: LadderRoleSchema,
    canEdit: z.boolean(),
    canManageEditors: z.boolean(),
    /** ROK-1832: viewer muted this group's notifications; absent for non-members. */
    notificationsMuted: z.boolean().optional(),
    /**
     * ROK-1815: `true` when the viewer's linked character holds rank 0 in the
     * latest WoW snapshot; absent otherwise. The hero label; ROK-2192: also
     * opens hub settings for the GM-allowed writes (Blizzard roster). Mirrors
     * the api's `holdsTopRank`; it is not `canEdit` (`GM_RANK_IMPLIES_EDIT =
     * false`, ROK-1794).
     */
    isGuildMaster: z.boolean().optional(),
    /**
     * ROK-1814: the viewer is an admin/operator (moderation affordances such
     * as the crest's "Remove upload"). Set by core on every hub page; absent
     * only from older servers — read a missing key as `false`.
     */
    isStaff: z.boolean().optional(),
    /**
     * ROK-1814 (operator ruling 2026-10-30): the viewer may change the hub
     * crest — `canEdit`, or the in-game guild master (rank 0) of a WoW guild.
     * Set by core on every hub page; read a missing key as `canEdit`.
     */
    canEditCrest: z.boolean().optional(),
  })
  .strict();
export type GuildViewerAccess = z.infer<typeof GuildViewerAccessSchema>;

/** One guild in a list (nav menu, Players card, game page, character badge). */
export const GuildSummarySchema = z
  .object({
    id,
    gameId: id,
    kind: GuildKindSchema,
    name: z.string(),
    region: z.string(),
    realmSlug: z.string().nullable(),
    /** The realm the addon reported (`guilds.raw_realm`) — display only; WoW: Forever rows have no `realmSlug`. */
    realmName: z.string().nullable(),
    faction: z.string().nullable(),
    memberCount: z.number().int().nonnegative(),
    lastSnapshotAt: isoDate.nullable(),
    /** ROK-1831 — `guilds.hidden_at` is set; sent to staff only. */
    hidden: z.boolean().optional(),
    /** ROK-1870 — community hubs only; absent ⇒ `active` (older fixtures parse). */
    status: HubStatusSchema.optional(),
    /** ROK-1870 — the short blurb a community hub was proposed with. */
    blurb: z.string().max(280).nullable().optional(),
    /** ROK-1893 — community hubs only, sent to the hub Leader and staff. */
    autoMembership: HubAutoMembershipModeSchema.optional(),
    /**
     * ROK-1906 — the hub's game slug, so plugin widgets and tabs can gate by
     * game on every hub kind (a `wow_guild` hub cannot otherwise tell Forever
     * from Classic). Optional so older fixtures parse.
     */
    gameSlug: z.string().max(100).optional(),
    /**
     * ROK-1950 / ROK-2015 — `game_server` and `wow_guild` hubs: the hub
     * carries a Raid Ledger name, so the Pelican sync / LedgerLink import
     * leaves it alone. Optional so older fixtures parse.
     */
    nameOverridden: z.boolean().optional(),
    /**
     * ROK-2015 — `wow_guild` only: the in-game name the last LedgerLink import
     * reported (what Reset goes back to). Optional so older fixtures parse.
     */
    inGameName: z.string().max(64).nullable().optional(),
    /**
     * ROK-1814 — the hub's resolved crest (upload or preset); null = initials.
     * Optional so older fixtures parse.
     */
    crest: GuildCrestSchema.nullable().optional(),
    /**
     * ROK-2074 — the hub Gallery picture the crest was picked from, while
     * that picture is still visible to every viewer (not removed, hidden or
     * gated); null otherwise (an uploaded or preset crest, or the picture
     * left the gallery). Sent on the hub page only; absent elsewhere.
     */
    crestMediaId: z.number().int().positive().nullable().optional(),
    /** ROK-1928 — Forever `wow_guild` hubs only; optional so older fixtures parse. */
    blizzardRoster: GuildBlizzardRosterSchema.optional(),
    /** ROK-1170 — Forever `wow_guild` hub page only; optional so older fixtures parse. */
    blizzardGuild: GuildBlizzardSummarySchema.optional(),
  })
  .strict();
export type GuildSummary = z.infer<typeof GuildSummarySchema>;

/** ROK-1870 — the community-hub columns of one member (other kinds omit it). */
export const GuildMemberCommunitySchema = z
  .object({
    /** The member's `users.id` — the id every `/hubs/:id/members/:userId` route takes (`memberId` is the row id). */
    userId: id,
    role: z.enum(["leader", "officer", "member"]),
    joinedAt: isoDate,
    /** ROK-1893 — how they joined; null on rows that predate it. */
    joinSource: HubJoinSourceSchema.nullable().optional(),
  })
  .strict();
export type GuildMemberCommunity = z.infer<typeof GuildMemberCommunitySchema>;

/** ROK-1831 — the game-server columns of one hub member (WoW rows omit it). */
export const GuildMemberServerSchema = z
  .object({
    lastSeenAt: isoDate.nullable(),
    onlineNow: z.boolean(),
    /** Last in-game character name presence saw on this server. */
    characterName: z.string().nullable(),
    /** The last way they qualified: seen on the server, or pressed Join. */
    source: z.enum(["presence", "manual"]),
    /** First sighting or Join (`hub_server_members.first_seen_at`); optional so older fixtures parse. */
    firstSeenAt: isoDate.nullable().optional(),
    /** ROK-2387 — the member's linked Discord name; members/staff only. */
    ownerDiscordName: OwnerDiscordNameSchema.optional(),
  })
  .strict();
export type GuildMemberServer = z.infer<typeof GuildMemberServerSchema>;

/** ROK-1173 — one row's presence at the latest guild export (ROK-1916). */
export const GuildMemberPresenceSchema = z
  .object({
    /** Online in the latest export; null = not reported. */
    online: z.boolean().nullable(),
    /** Whole days offline before that export; null = not reported. */
    lastOnlineDays: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type GuildMemberPresence = z.infer<typeof GuildMemberPresenceSchema>;

/** One roster row. Unlinked rows have `characterId: null` and no role. */
/**
 * ROK-2128 (FLAG 3) — how a roster row's RL link was made (staff-only).
 * ROK-2115 (Ruling 6, additive): `armory` — linked only by the Blizzard
 * character id of an Armory-imported character (self-asserted, no LedgerLink
 * GUID proof) and not picked from the roster.
 */
export const GuildMemberLinkViaSchema = z.enum([
  "roster_pick",
  "import",
  "armory",
]);
export type GuildMemberLinkVia = z.infer<typeof GuildMemberLinkViaSchema>;

export const GuildMemberRowSchema = z
  .object({
    memberId: id,
    name: z.string(),
    class: z.string().nullable(),
    level: z.number().int().nullable(),
    rankIndex: z.number().int().nullable(),
    rankName: z.string().nullable(),
    /** Linked character's `roleOverride ?? role`. */
    effectiveRole: CharacterRoleSchema.nullable(),
    /** `characters.id` is a UUID; null when no RL character links (D9). */
    characterId: z.string().uuid().nullable(),
    isMain: z.boolean(),
    server: GuildMemberServerSchema.optional(),
    /** ROK-1870 — set on community-hub rows only. */
    community: GuildMemberCommunitySchema.optional(),
    /**
     * ROK-1794 (review): STAFF-ONLY — the RL account linked to this row and
     * since when, so a grant is never made on the roster name alone. Omitted
     * for every other viewer.
     */
    linkedAccount: z
      .object({
        username: z.string(),
        linkedSince: isoDate,
        /**
         * ROK-2128 (FLAG 3) — how the link was made: `roster_pick` when the
         * player claimed the row from the guild roster pick list (a
         * self-asserted link), `armory` when linked only by an Armory
         * import's Blizzard id (ROK-2115), `import` otherwise. Optional
         * (additive).
         */
        linkVia: GuildMemberLinkViaSchema.optional(),
      })
      .strict()
      .optional(),
    /**
     * ROK-1173 — presence from the latest guild export (ROK-1916 columns).
     * Omitted when the export never reported it (sorts last under "Last seen").
     */
    presence: GuildMemberPresenceSchema.optional(),
    /** ROK-1173 — set only on the viewer's own linked rows; omitted otherwise. */
    isViewer: z.literal(true).optional(),
    /** ROK-1173 — linked character's `characters.avatar_url`; omitted when none. */
    avatarUrl: z.string().nullable().optional(),
    /**
     * ROK-2133 (Q10) — the member's Armory item level, spec and role: the
     * linked character's synced columns, else the roster Armory snapshot.
     * Omitted when neither has them (additive).
     */
    itemLevel: z.number().int().nonnegative().optional(),
    spec: z.string().max(50).optional(),
    role: CharacterRoleSchema.optional(),
    /** ROK-2387 — the linked character owner's Discord name (members/staff). */
    ownerDiscordName: OwnerDiscordNameSchema.optional(),
  })
  .strict();
export type GuildMemberRow = z.infer<typeof GuildMemberRowSchema>;

/** Roster group for one rank, ordered by `rankIndex` ascending (0 = GM). */
export const GuildRankGroupSchema = z
  .object({
    rankIndex: z.number().int().nullable(),
    rankName: z.string().nullable(),
    members: z.array(GuildMemberRowSchema),
  })
  .strict();
export type GuildRankGroup = z.infer<typeof GuildRankGroupSchema>;

/** `GET /plugins/wow/guilds/:id` — hero fields + roster grouped by rank. */
/**
 * Roster role mix: ONE count per linked RL user (their main in this guild,
 * else their highest-rank character) PLUS one per unlinked roster member
 * (ROK-2158). Each is counted by the same role the Members row shows: the
 * manual override, else the Armory role, else the character's role; a
 * member with no known role counts as `unknown`.
 */
export const GuildRoleCountsSchema = z
  .object({
    tank: z.number().int().nonnegative(),
    healer: z.number().int().nonnegative(),
    dps: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
  })
  .strict();
export type GuildRoleCounts = z.infer<typeof GuildRoleCountsSchema>;

/** ROK-1831 — the game-server hero block of a `game_server` hub page. */
/** ROK-1831 — one row of the server hub's "Recent arrivals" widget (first-seen only). */
export const GuildServerArrivalSchema = z
  .object({
    memberId: id,
    name: z.string(),
    characterName: z.string().nullable(),
    firstSeenAt: isoDate,
    /** ROK-2387 — the member's linked Discord name; members/staff only. */
    ownerDiscordName: OwnerDiscordNameSchema.optional(),
  })
  .strict();
export type GuildServerArrival = z.infer<typeof GuildServerArrivalSchema>;

export const GuildPageServerSchema = z
  .object({
    pelicanServerId: id,
    gameSlug: z.string(),
    gameIconUrl: z.string().nullable(),
    state: GameServerStateSchema,
    /** The viewer pressed Join and has not left. */
    viewerJoined: z.boolean(),
    /** Newest five members by first sighting; optional so older fixtures parse. */
    recentArrivals: z.array(GuildServerArrivalSchema).max(5).optional(),
    /**
     * Distinct players on the server right now, claimed or not (ROK-1932) —
     * sent to every viewer, visitors included (they get no rows to count).
     * Optional: older fixtures.
     */
    onlineCount: z.number().int().nonnegative().optional(),
    /**
     * ROK-1932 — how many of `onlineCount` have no character linked to a Raid
     * Ledger user yet (the claim nudge). Absent ⇒ unknown; 0 ⇒ all linked.
     */
    unlinkedOnlineCount: z.number().int().nonnegative().optional(),
    /** ROK-1950 — the Pelican server's own name (what a rename reset goes back to). */
    serverName: z.string().max(64).optional(),
  })
  .strict();
export type GuildPageServer = z.infer<typeof GuildPageServerSchema>;

/** ROK-1870 — the community-hub block of the page payload (sent for `game_community` only). */
export const GuildPageCommunitySchema = z
  .object({
    status: HubStatusSchema,
    blurb: z.string().max(280).nullable(),
    viewerJoined: z.boolean(),
    viewerBanned: z.boolean(),
    canJoin: z.boolean(),
    joinBlockedReason: z
      .enum(["not-in-discord", "banned", "archived"])
      .nullable(),
    leader: z
      .object({
        userId: id,
        username: z.string(),
        avatarUrl: z.string().nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type GuildPageCommunity = z.infer<typeof GuildPageCommunitySchema>;

export const GuildPageSchema = z
  .object({
    guild: GuildSummarySchema,
    /** Display name of whoever imported the latest snapshot, if known. */
    importedBy: z.string().nullable(),
    viewer: GuildViewerAccessSchema,
    ranks: z.array(GuildRankGroupSchema),
    roleCounts: GuildRoleCountsSchema,
    server: GuildPageServerSchema.optional(),
    /** ROK-1870 — present for `game_community` hubs only. */
    community: GuildPageCommunitySchema.optional(),
    /** ROK-1918 — saved Overview layout; `null`/absent = registry default. */
    widgetPrefs: HubWidgetPrefsSchema.nullable().optional(),
  })
  .strict();
export type GuildPage = z.infer<typeof GuildPageSchema>;

/** One of the viewer's guilds: summary + their best (lowest) rank + edit right. */
export const MyGuildSchema = GuildSummarySchema.extend({
  rankIndex: z.number().int().nullable(),
  rankName: z.string().nullable(),
  canEdit: z.boolean(),
  /** ROK-1786 — first line of the GM post (≤120 chars), null when unset. */
  gmPostHeadline: z.string().nullable(),
  /** ROK-1831 D6 — the hub game's icon (`games.cover_url`) for the nav menu; null/absent = generic crest. */
  gameIconUrl: z.string().nullable().optional(),
}).strict();
export type MyGuild = z.infer<typeof MyGuildSchema>;

/** `GET /plugins/wow/guilds/mine` — guilds the viewer is a member of. */
export const MyGuildsSchema = z
  .object({ guilds: z.array(MyGuildSchema) })
  .strict();
export type MyGuilds = z.infer<typeof MyGuildsSchema>;

/** `GET /plugins/wow/guilds?gameId=` — guilds of a game the viewer can open. */
export const GuildListQuerySchema = z
  .object({ gameId: z.coerce.number().int().positive() })
  .strict();
export type GuildListQuery = z.infer<typeof GuildListQuerySchema>;

/** `GET /plugins/wow/guilds/by-character/:characterId` — the badge's guild. */
export const CharacterGuildSchema = z
  .object({
    data: z
      .object({
        guild: GuildSummarySchema,
        rankName: z.string().nullable(),
        /** The signed-in viewer may open the guild page (member or staff). */
        viewerCanOpen: z.boolean(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type CharacterGuild = z.infer<typeof CharacterGuildSchema>;

export const GUILD_EDITOR_KINDS = ["rank", "member"] as const;
export const GuildEditorKindSchema = z.enum(GUILD_EDITOR_KINDS);
export type GuildEditorKind = z.infer<typeof GuildEditorKindSchema>;

/** One delegation grant: a whole rank, or one guild member row. */
export const GuildEditorSchema = z
  .object({
    id,
    guildId: id,
    kind: GuildEditorKindSchema,
    rankIndex: z.number().int().nonnegative().nullable(),
    rankName: z.string().nullable(),
    guildMemberId: id.nullable(),
    memberName: z.string().nullable(),
    grantedBy: z.string().nullable(),
    createdAt: isoDate,
    /**
     * ROK-1794: whether the grant confers rights right now — rank grants
     * never; a member grant only while its row has a link confirmed before
     * the grant was made.
     */
    effective: z.boolean().optional(),
    /** ROK-1794: the RL account a member grant currently resolves to, if any. */
    linkedUsername: z.string().nullable().optional(),
  })
  .strict();
export type GuildEditor = z.infer<typeof GuildEditorSchema>;

export const GuildEditorListSchema = z
  .object({ editors: z.array(GuildEditorSchema) })
  .strict();
export type GuildEditorList = z.infer<typeof GuildEditorListSchema>;

/** `POST /plugins/wow/guilds/:id/editors` — rank 0 is the GM, never granted. */
export const CreateGuildEditorSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("rank"),
      rankIndex: z.number().int().positive(),
    })
    .strict(),
  z.object({ kind: z.literal("member"), guildMemberId: id }).strict(),
]);
export type CreateGuildEditorInput = z.infer<typeof CreateGuildEditorSchema>;

/** `DELETE /plugins/wow/guilds/:id/editors/:editorId` path params. */
export const DeleteGuildEditorParamsSchema = z
  .object({
    id: z.coerce.number().int().positive(),
    editorId: z.coerce.number().int().positive(),
  })
  .strict();
export type DeleteGuildEditorParams = z.infer<
  typeof DeleteGuildEditorParamsSchema
>;
