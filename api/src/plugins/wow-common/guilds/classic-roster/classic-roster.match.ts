/**
 * ROK-2266 D8 — pure Classic roster matcher + row builders.
 *
 * Classic rosters carry full names AND each member's realm (connected realms
 * put sibling-realm members in one roster), so identity is simpler than the
 * Forever first-name rules (no ROK-2139 pairing, no GUID guard):
 *   1. same `blizzard_character_id` wins (covers renames);
 *   2. else same (realm slug, lower(name)) on a row whose id is null, or
 *      equal, or the member carries no id;
 *   3. else the member is new (insert).
 * A stored row that pairs with no member is departed. Each row pairs at most
 * once; id matches are taken for the whole roster before any name match, so a
 * name can never steal a row its id-owner claims later.
 */
import {
  classNameForForeverId,
  nextRankName,
} from '../blizzard-roster-sync.helpers';
import type { ClassicGuildMember } from './classic-guild.fetch';

/** The stored `guild_members` columns the matcher reads. */
export interface ClassicExistingRow {
  id: number;
  blizzardCharacterId: number | null;
  characterName: string;
  realmSlug: string | null;
  rankIndex: number | null;
  rankName: string | null;
}

/** Pairing of API members with stored rows. */
export interface ClassicRosterMatch {
  matched: { existingId: number; member: ClassicGuildMember }[];
  /** Members with no stored row — to insert. */
  unmatched: ClassicGuildMember[];
  /** Stored rows no member paired with (soft-removal candidates). */
  departedIds: number[];
}

/** Identity key: realm slug + NFC lower-cased name (mirrors the SQL index). */
export function classicMemberKey(realmSlug: string, name: string): string {
  return `${realmSlug.toLowerCase()}\u0000${name.normalize('NFC').toLowerCase()}`;
}

function nameCandidates(
  rows: readonly ClassicExistingRow[],
): Map<string, ClassicExistingRow[]> {
  const byKey = new Map<string, ClassicExistingRow[]>();
  for (const row of rows) {
    if (row.realmSlug === null) continue;
    const key = classicMemberKey(row.realmSlug, row.characterName);
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }
  return byKey;
}

function nameHit(
  member: ClassicGuildMember,
  byKey: Map<string, ClassicExistingRow[]>,
  used: Set<number>,
): ClassicExistingRow | undefined {
  const rows = byKey.get(classicMemberKey(member.realmSlug, member.name)) ?? [];
  return rows.find(
    (row) =>
      !used.has(row.id) &&
      (member.blizzardId === null ||
        row.blizzardCharacterId === null ||
        row.blizzardCharacterId === member.blizzardId),
  );
}

/** Pass 1: pair members to rows by Blizzard id, marking rows used. */
function idPairs(
  existing: readonly ClassicExistingRow[],
  incoming: readonly ClassicGuildMember[],
  used: Set<number>,
): Map<ClassicGuildMember, number> {
  const byId = new Map<number, ClassicExistingRow>();
  for (const row of existing) {
    const id = row.blizzardCharacterId;
    if (id !== null && !byId.has(id)) byId.set(id, row);
  }
  const pairs = new Map<ClassicGuildMember, number>();
  for (const member of incoming) {
    const hit =
      member.blizzardId === null ? undefined : byId.get(member.blizzardId);
    if (hit === undefined || used.has(hit.id)) continue;
    used.add(hit.id);
    pairs.set(member, hit.id);
  }
  return pairs;
}

/**
 * Pair API members with stored rows (D8, AC5).
 * @param existing - Every stored member row of the guild.
 * @param incoming - Mapped Classic roster members.
 */
export function matchClassicRoster(
  existing: readonly ClassicExistingRow[],
  incoming: readonly ClassicGuildMember[],
): ClassicRosterMatch {
  const used = new Set<number>();
  const pairs = idPairs(existing, incoming, used);
  const byKey = nameCandidates(existing);
  const matched: ClassicRosterMatch['matched'] = [];
  const unmatched: ClassicGuildMember[] = [];
  for (const member of incoming) {
    const existingId = pairs.get(member) ?? nameHit(member, byKey, used)?.id;
    if (existingId === undefined) {
      unmatched.push(member);
      continue;
    }
    used.add(existingId);
    matched.push({ existingId, member });
  }
  const departedIds = existing.filter((r) => !used.has(r.id)).map((r) => r.id);
  return { matched, unmatched, departedIds };
}

/** The columns a Classic sync updates on a matched row. */
export interface ClassicRosterUpdatePatch {
  characterName: string;
  realmSlug: string;
  level: number;
  class?: string;
  rankIndex: number;
  rankName: string | null;
  blizzardCharacterId?: number;
  lastSeenAt: Date;
  blizzardSeenAt: Date;
  updatedAt: Date;
}

/**
 * UPDATE for a matched row: name + realm follow the API (renames, realm
 * transfers inside a connected realm); class and id only when the API has
 * one; the stored rank name survives only while the rank index is unchanged.
 */
export function classicRosterUpdatePatch(
  existing: Pick<ClassicExistingRow, 'rankIndex' | 'rankName'>,
  member: ClassicGuildMember,
  now: Date,
): ClassicRosterUpdatePatch {
  const className = classNameForForeverId(member.classId);
  return {
    characterName: member.name,
    realmSlug: member.realmSlug,
    level: member.level,
    ...(className === null ? {} : { class: className }),
    rankIndex: member.rank,
    rankName: nextRankName(existing.rankIndex, existing.rankName, member.rank),
    ...(member.blizzardId === null
      ? {}
      : { blizzardCharacterId: member.blizzardId }),
    lastSeenAt: now,
    blizzardSeenAt: now,
    updatedAt: now,
  };
}

/** INSERT values for a new member (D14: no GUID, no rank name, `blizzard`). */
export function classicRosterInsertValues(
  guildId: number,
  member: ClassicGuildMember,
  now: Date,
) {
  return {
    guildId,
    guid: null,
    blizzardCharacterId: member.blizzardId,
    realmSlug: member.realmSlug,
    characterName: member.name,
    level: member.level,
    class: classNameForForeverId(member.classId),
    rankIndex: member.rank,
    rankName: null,
    source: 'blizzard',
    lastSeenAt: now,
    blizzardSeenAt: now,
    capturedByUserId: null,
    updatedAt: now,
  };
}
