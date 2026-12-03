import type {
  GuildServerArrival,
  GuildMemberRow,
  GuildPage,
  GuildPageServer,
  GuildSummary,
  LadderRole,
} from '@raid-ledger/contract';
import { viewerAccess } from '../../../guilds/guild-access.service';

/** One live member of a server hub, as loaded for the page. */
export interface ServerMemberRecord {
  memberId: number;
  userId: number;
  name: string;
  steamId: string | null;
  source: 'presence' | 'manual';
  lastSeenAt: Date | null;
  joinedAt: Date | null;
  leftAt: Date | null;
  characterName: string | null;
  firstSeenAt: Date | null;
}

/** How many arrivals the Overview widget lists (contract max). */
export const RECENT_ARRIVALS_LIMIT = 5;

/** A member row with the game-server columns; every WoW column is null. */
export function toServerMemberRow(
  r: ServerMemberRecord,
  onlineNow: boolean,
  ownerDiscordName?: string,
): GuildMemberRow {
  return {
    memberId: r.memberId,
    name: r.name,
    class: null,
    level: null,
    rankIndex: null,
    rankName: null,
    effectiveRole: null,
    characterId: null,
    isMain: false,
    server: {
      lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
      onlineNow,
      characterName: r.characterName,
      source: r.source,
      firstSeenAt: r.firstSeenAt?.toISOString() ?? null,
      ...(ownerDiscordName ? { ownerDiscordName } : {}),
    },
  };
}

/** Online first, then most recently seen (never seen last), then name. */
export function orderServerMembers(rows: GuildMemberRow[]): GuildMemberRow[] {
  const seen = (r: GuildMemberRow): string => r.server?.lastSeenAt ?? '';
  return [...rows].sort((a, b) => {
    const online = Number(b.server?.onlineNow) - Number(a.server?.onlineNow);
    if (online !== 0) return online;
    const bySeen = seen(b).localeCompare(seen(a));
    return bySeen !== 0 ? bySeen : a.name.localeCompare(b.name);
  });
}

/** "Recent arrivals" (operator ruling: first-seen only) — newest first, never-seen skipped. */
export function recentArrivals(
  members: readonly ServerMemberRecord[],
  ownerDiscordNames?: ReadonlyMap<number, string>,
): GuildServerArrival[] {
  const seen = members.flatMap((r) =>
    r.firstSeenAt === null ? [] : [{ r, at: r.firstSeenAt }],
  );
  return seen
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, RECENT_ARRIVALS_LIMIT)
    .map(({ r, at }) => {
      const owner = ownerDiscordNames?.get(r.userId);
      return {
        memberId: r.memberId,
        name: r.name,
        characterName: r.characterName,
        firstSeenAt: at.toISOString(),
        ...(owner ? { ownerDiscordName: owner } : {}),
      };
    });
}

/** Inputs of `buildServerHubPage`. */
export interface ServerHubPageInput {
  guild: GuildSummary;
  role: LadderRole;
  viewerId: number;
  members: ServerMemberRecord[];
  /** Distinct SteamIDs on the server right now (presence keys players by SteamID). */
  onlineSteamIds: ReadonlySet<string>;
  /** ROK-2387 — userId → linked Discord name; set for members/staff only. */
  ownerDiscordNames?: ReadonlyMap<number, string>;
  /**
   * ROK-1932: the online SteamIDs with a character claimed by any Raid Ledger
   * user; null when the game has no characters to claim (count omitted).
   */
  claimedSteamIds: ReadonlySet<string> | null;
  /** The hero block minus `viewerJoined`; undefined when the server is gone or unmapped. */
  server: Omit<GuildPageServer, 'viewerJoined'> | undefined;
}

/** The hero's head-counts: every player online, and how many are unclaimed. */
interface OnlineCounts {
  onlineCount: number;
  unlinkedOnlineCount?: number;
}

/**
 * ROK-1932: counts every player on the server, claimed or not — not just hub
 * members — so the hero matches who is actually playing. Numbers only, so a
 * visitor gets them too.
 */
export function onlineCounts(
  online: ReadonlySet<string>,
  claimed: ReadonlySet<string> | null,
): OnlineCounts {
  if (claimed === null) return { onlineCount: online.size };
  const unlinked = [...online].filter((id) => !claimed.has(id)).length;
  return { onlineCount: online.size, unlinkedOnlineCount: unlinked };
}

/**
 * The hero block for this viewer. Counts go to every viewer (Codex r2 P3);
 * recent arrivals only to non-visitors.
 */
function serverBlock(
  input: ServerHubPageInput,
  server: Omit<GuildPageServer, 'viewerJoined'>,
  visitor: boolean,
): GuildPageServer {
  // `members` is already the L-2 current set (manual not left OR seen inside
  // the window and after any Leave), so presence-only members count as joined.
  const joined = input.members.some((r) => r.userId === input.viewerId);
  const base: GuildPageServer = {
    ...server,
    viewerJoined: joined,
    ...onlineCounts(input.onlineSteamIds, input.claimedSteamIds),
  };
  if (visitor) return base;
  return {
    ...base,
    recentArrivals: recentArrivals(input.members, input.ownerDiscordNames),
  };
}

/**
 * ROK-1831: the `game_server` hub page — one unranked group, zero role counts.
 * Members-first privacy: a visitor gets the hero, server block, Join and the
 * member COUNT, but no member rows and no recent arrivals.
 */
export function buildServerHubPage(input: ServerHubPageInput): GuildPage {
  const rows = input.members.map((r) =>
    toServerMemberRow(
      r,
      r.steamId !== null && input.onlineSteamIds.has(r.steamId),
      input.ownerDiscordNames?.get(r.userId),
    ),
  );
  const visitor = input.role === 'visitor';
  return {
    guild: { ...input.guild, memberCount: rows.length },
    importedBy: null,
    viewer: viewerAccess(input.role),
    ranks: [
      {
        rankIndex: null,
        rankName: null,
        members: visitor ? [] : orderServerMembers(rows),
      },
    ],
    roleCounts: { tank: 0, healer: 0, dps: 0, unknown: 0 },
    ...(input.server
      ? { server: serverBlock(input, input.server, visitor) }
      : {}),
  };
}
