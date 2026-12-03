import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  CharacterRoleSchema,
  type CharacterRole,
  type GuildMemberRow,
  type GuildRankGroup,
} from '@raid-ledger/contract';
import * as schema from '../../../drizzle/schema';
import { characterLink, inLatestSnapshot } from './guild-membership.helpers';
import {
  armoryDtoFields,
  memberArmoryColumns,
  memberSnapshotJoin,
  type ArmoryFieldsRow,
} from './roster-armory-fields';

/**
 * ROK-1785 — the guild page roster: latest-snapshot `guild_members` rows,
 * each LEFT-joined to the RL character that carries its GUID (same game) for
 * the character link (D9) and the role. Grouped by rank, sorted by name.
 */

type Db = PostgresJsDatabase<typeof schema>;

const { guilds, guildMembers, guildMemberArmory, characters, users } = schema;

/** The character's owner is active — a deactivated user's characters never link (D3). */
export function ownerIsActive() {
  return sql`exists (select 1 from ${users} where ${users.id} = ${characters.userId} and ${users.deactivatedAt} is null)`;
}

/**
 * One raw roster row as the query returns it. ROK-2133: the optional
 * `armory*` columns (character first, else member snapshot) — optional so
 * hand-built fixtures stay valid; the query always sets them.
 */
export interface RawRosterRow extends ArmoryFieldsRow {
  memberId: number;
  name: string;
  class: string | null;
  level: number | null;
  rankIndex: number | null;
  rankName: string | null;
  characterId: string | null;
  /** Owner of the linked character (null when unlinked). */
  userId: number | null;
  role: string | null;
  roleOverride: string | null;
  isMain: boolean | null;
  /** ROK-1916 — online in the latest guild export; null = never reported. */
  onlineAtExport: boolean | null;
  /** ROK-1916 — whole days offline before that export (verbatim). */
  lastOnlineDays: number | null;
  /**
   * ROK-1173 — linked character's `characters.avatar_url`. Optional so the
   * many hand-built fixtures of this row stay valid; the query always sets it.
   */
  avatarUrl?: string | null;
}

/**
 * ROK-2158 — a roster member's role, the ONE resolver behind the Members
 * row's `effectiveRole` and the guild's `roleCounts`: the manual
 * `roleOverride`, else the Armory role (`armoryRole` — an Armory-synced
 * character's own, else the member's verified snapshot), else the linked
 * character's `role`. Each is narrowed to the contract's role enum; an
 * invalid or missing value falls through. Null = no known role.
 */
export function effectiveRole(
  row: Pick<RawRosterRow, 'roleOverride' | 'role' | 'armoryRole'>,
): CharacterRole | null {
  for (const candidate of [row.roleOverride, row.armoryRole, row.role]) {
    const parsed = CharacterRoleSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/** STAFF-ONLY roster link details, by linked character id (ROK-1794). */
export type RosterLinks = Map<
  string,
  NonNullable<GuildMemberRow['linkedAccount']>
>;

/**
 * ROK-1173 — the optional per-row extras: presence (omitted when the export
 * never reported it), `isViewer` (the viewer's own linked rows only) and the
 * linked character's avatar (omitted when it has none).
 */
export function rosterRowExtras(
  row: RawRosterRow,
  viewerId?: number,
): Pick<GuildMemberRow, 'presence' | 'isViewer' | 'avatarUrl'> {
  const reported = row.onlineAtExport !== null || row.lastOnlineDays !== null;
  const own =
    viewerId !== undefined && row.userId !== null && row.userId === viewerId;
  return {
    ...(reported
      ? {
          presence: {
            online: row.onlineAtExport,
            lastOnlineDays: row.lastOnlineDays,
          },
        }
      : {}),
    ...(own ? { isViewer: true as const } : {}),
    ...(row.avatarUrl ? { avatarUrl: row.avatarUrl } : {}),
  };
}

/**
 * `viewerId` marks the viewer's own rows (ROK-1173); omit it for no marking.
 * `ownerNames` (userId → Discord label, ROK-2387) is passed for members/staff.
 */
export function toMemberRow(
  row: RawRosterRow,
  links?: RosterLinks,
  viewerId?: number,
  ownerNames?: ReadonlyMap<number, string>,
): GuildMemberRow {
  const account =
    row.characterId === null ? undefined : links?.get(row.characterId);
  const ownerName =
    row.userId === null ? undefined : ownerNames?.get(row.userId);
  return {
    memberId: row.memberId,
    name: row.name,
    class: row.class,
    level: row.level,
    rankIndex: row.rankIndex,
    rankName: row.rankName,
    effectiveRole: effectiveRole(row),
    characterId: row.characterId,
    isMain: row.isMain ?? false,
    ...(account ? { linkedAccount: account } : {}),
    ...(ownerName ? { ownerDiscordName: ownerName } : {}),
    ...rosterRowExtras(row, viewerId),
    ...armoryDtoFields(row),
  };
}

/** One row per member: a GUID can match characters in several regions. */
export function dedupeByMember(rows: RawRosterRow[]): RawRosterRow[] {
  const seen = new Map<number, RawRosterRow>();
  for (const row of rows) {
    const prev = seen.get(row.memberId);
    if (!prev || (row.isMain && !prev.isMain)) seen.set(row.memberId, row);
  }
  return [...seen.values()];
}

/** Rank ascending (null ranks last), then name (case-insensitive). */
export function compareRosterRows(a: RawRosterRow, b: RawRosterRow): number {
  const ra = a.rankIndex ?? Number.MAX_SAFE_INTEGER;
  const rb = b.rankIndex ?? Number.MAX_SAFE_INTEGER;
  if (ra !== rb) return ra - rb;
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

/**
 * Group sorted rows by rank; the group's name is its first row's rank name.
 * `links` is passed for staff viewers only (ROK-1794) — never for anyone else.
 * `viewerId` flags the viewer's own linked rows `isViewer` (ROK-1173).
 * `ownerNames` adds each row's owner Discord label (ROK-2387).
 */
export function groupRoster(
  rows: RawRosterRow[],
  links?: RosterLinks,
  viewerId?: number,
  ownerNames?: ReadonlyMap<number, string>,
): GuildRankGroup[] {
  const sorted = dedupeByMember(rows).sort(compareRosterRows);
  const groups: GuildRankGroup[] = [];
  for (const row of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.rankIndex === row.rankIndex) {
      last.members.push(toMemberRow(row, links, viewerId, ownerNames));
      continue;
    }
    groups.push({
      rankIndex: row.rankIndex,
      rankName: row.rankName,
      members: [toMemberRow(row, links, viewerId, ownerNames)],
    });
  }
  return groups;
}

/** The columns of a {@link RawRosterRow}. */
const ROSTER_COLUMNS = {
  memberId: guildMembers.id,
  name: guildMembers.characterName,
  class: guildMembers.class,
  level: guildMembers.level,
  rankIndex: guildMembers.rankIndex,
  rankName: guildMembers.rankName,
  characterId: characters.id,
  userId: characters.userId,
  role: characters.role,
  roleOverride: characters.roleOverride,
  isMain: characters.isMain,
  onlineAtExport: guildMembers.onlineAtExport,
  lastOnlineDays: guildMembers.lastOnlineDays,
  avatarUrl: characters.avatarUrl,
  ...memberArmoryColumns,
};

/** The guild's latest-snapshot roster rows, joined to linked characters. */
export async function loadRosterRows(
  db: Db,
  guildId: number,
): Promise<RawRosterRow[]> {
  return db
    .select(ROSTER_COLUMNS)
    .from(guildMembers)
    .innerJoin(guilds, eq(guilds.id, guildMembers.guildId))
    .leftJoin(characters, and(characterLink(), ownerIsActive()))
    .leftJoin(guildMemberArmory, memberSnapshotJoin())
    .where(and(eq(guildMembers.guildId, guildId), inLatestSnapshot()))
    .orderBy(asc(guildMembers.rankIndex), asc(guildMembers.characterName));
}

/**
 * ROK-1926 — `characterId → memberId` for just `charIds` among the guild's
 * latest-snapshot rows (one bounded query; first row in roster order wins).
 */
export async function loadRosterMemberIds(
  db: Db,
  guildId: number,
  charIds: readonly string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (charIds.length === 0) return map;
  const rows = await db
    .select({ memberId: guildMembers.id, characterId: characters.id })
    .from(guildMembers)
    .innerJoin(guilds, eq(guilds.id, guildMembers.guildId))
    .innerJoin(characters, and(characterLink(), ownerIsActive()))
    .where(
      and(
        eq(guildMembers.guildId, guildId),
        inLatestSnapshot(),
        inArray(characters.id, [...charIds]),
      ),
    )
    .orderBy(asc(guildMembers.rankIndex), asc(guildMembers.characterName));
  for (const r of rows) {
    if (!map.has(r.characterId)) map.set(r.characterId, r.memberId);
  }
  return map;
}
