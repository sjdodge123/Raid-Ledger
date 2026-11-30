/**
 * ROK-2266 — apply one fetched Classic roster inside ONE transaction, under
 * the same advisory lock the addon import and the Forever sync take
 * (`lockGuildName`). Every refusal (superseded / stale / D9 guild-id
 * mismatch) is decided by READS under the lock before the first write, so a
 * refused roster writes nothing and no statement can fail mid-transaction.
 * Nothing is deleted: a departed member just falls out of
 * `inLatestSnapshot()` when `last_snapshot_at` moves to T (Forever semantics).
 */
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import { guildMembers, guilds } from '../../../../drizzle/schema';
import type {
  AddonImportTx,
  RosterFlag,
} from '../../addon-import/addon-import-apply.types';
import {
  insertDings,
  levelUpsById,
} from '../../addon-import/addon-import-guild.dings';
import {
  auditRosterChange,
  checkRosterChange,
  type RosterActor,
  type RosterCheck,
} from '../../addon-import/addon-import-guild.guard';
import { lockGuildName } from '../../addon-import/addon-import.locks';
import type { ClassicGuildRoster } from './classic-guild.fetch';
import {
  classicRosterInsertValues,
  classicRosterUpdatePatch,
  matchClassicRoster,
  type ClassicExistingRow,
  type ClassicRosterMatch,
} from './classic-roster.match';

/** The Blizzard sync as a roster actor (system, never a staff import). */
export const CLASSIC_ROSTER_ACTOR: RosterActor = {
  kind: 'system',
  source: 'blizzard',
};

/** The guild columns the apply needs (identity as it was at fetch time). */
export interface ClassicSyncGuild {
  id: number;
  gameId: number;
  region: string;
  nameKey: string;
  realmSlug: string;
  guildSlug: string;
}

/** Why a roster was not written; `null` when it was applied. */
export type ClassicApplyRefusal =
  | { kind: 'superseded' }
  | { kind: 'stale' }
  | { kind: 'mismatch'; reason: string };

/** What one apply did. Counts are zero when `refusal` is set. */
export interface ClassicApplyResult {
  refusal: ClassicApplyRefusal | null;
  updated: number;
  inserted: number;
  departed: number;
  flag: RosterFlag | null;
}

type LoadedRow = ClassicExistingRow & { level: number | null };

/** Stored guild state read under the lock. */
interface LockedGuild {
  guildSlug: string | null;
  realmSlug: string | null;
  snapshot: Date | null;
  blizzardGuildId: number | null;
}

async function readLocked(
  tx: AddonImportTx,
  guildId: number,
): Promise<LockedGuild | null> {
  const [row] = await tx
    .select({
      guildSlug: guilds.guildSlug,
      realmSlug: guilds.realmSlug,
      snapshot: guilds.lastSnapshotAt,
      blizzardGuildId: guilds.blizzardGuildId,
    })
    .from(guilds)
    .where(eq(guilds.id, guildId));
  return row ?? null;
}

/**
 * Pure: the refusal for this roster, or null. Superseded when the slug or
 * realm changed/cleared after the fetch; stale when a newer snapshot landed;
 * mismatch (D9) when the body names a different Blizzard guild than stored.
 */
export function applyRefusal(
  stored: LockedGuild | null,
  guild: Pick<ClassicSyncGuild, 'guildSlug' | 'realmSlug'>,
  bodyGuildId: number | null,
  now: Date,
): ClassicApplyRefusal | null {
  if (stored === null) return { kind: 'superseded' };
  if (stored.guildSlug !== guild.guildSlug) return { kind: 'superseded' };
  if (stored.realmSlug !== guild.realmSlug) return { kind: 'superseded' };
  if (stored.snapshot !== null && stored.snapshot > now) {
    return { kind: 'stale' };
  }
  const known = stored.blizzardGuildId;
  if (known !== null && bodyGuildId === null) {
    const reason = `Blizzard returned no guild id for ${guild.realmSlug}/${guild.guildSlug}, but this hub is guild id ${known}`;
    return { kind: 'mismatch', reason };
  }
  if (known !== null && bodyGuildId !== null && known !== bodyGuildId) {
    const reason = `Blizzard returned guild id ${bodyGuildId} for ${guild.realmSlug}/${guild.guildSlug}, but this hub is guild id ${known}`;
    return { kind: 'mismatch', reason };
  }
  return null;
}

async function loadExisting(
  tx: AddonImportTx,
  guildId: number,
): Promise<LoadedRow[]> {
  return tx
    .select({
      id: guildMembers.id,
      blizzardCharacterId: guildMembers.blizzardCharacterId,
      characterName: guildMembers.characterName,
      realmSlug: guildMembers.realmSlug,
      rankIndex: guildMembers.rankIndex,
      rankName: guildMembers.rankName,
      level: guildMembers.level,
    })
    .from(guildMembers)
    .where(eq(guildMembers.guildId, guildId));
}

/** Stamp the guild at T (never back in time); stores a first-seen guild id. */
async function stampGuild(
  tx: AddonImportTx,
  guildId: number,
  members: number,
  blizzardGuildId: number | null,
  now: Date,
): Promise<boolean> {
  const rows = await tx
    .update(guilds)
    .set({
      lastSnapshotAt: now,
      memberCount: members,
      blizzardRosterStatus: 'ok',
      blizzardRosterSyncedAt: now,
      ...(blizzardGuildId === null ? {} : { blizzardGuildId }),
      updatedAt: now,
    })
    .where(
      and(
        eq(guilds.id, guildId),
        or(isNull(guilds.lastSnapshotAt), lte(guilds.lastSnapshotAt, now)),
      ),
    )
    .returning({ id: guilds.id });
  return rows.length > 0;
}

/** UPDATE matched rows, INSERT the rest (no unique key can collide: guid NULL). */
async function writeMembers(
  tx: AddonImportTx,
  guildId: number,
  existing: readonly LoadedRow[],
  match: ClassicRosterMatch,
  now: Date,
): Promise<void> {
  const byId = new Map(existing.map((r) => [r.id, r]));
  for (const { existingId, member } of match.matched) {
    const row = byId.get(existingId);
    if (row === undefined) continue;
    await tx
      .update(guildMembers)
      .set(classicRosterUpdatePatch(row, member, now))
      .where(eq(guildMembers.id, existingId));
  }
  if (match.unmatched.length === 0) return;
  await tx
    .insert(guildMembers)
    .values(
      match.unmatched.map((m) => classicRosterInsertValues(guildId, m, now)),
    );
}

/** The roster check of a hub's FIRST roster: unmeasured, never flagged. */
const FIRST_ROSTER: RosterCheck = {
  delta: { removed: 0, added: 0 },
  flag: null,
};

/**
 * Mass-removal guard + dings, keyed by stored member id (Forever rules). A
 * hub with no stored member yet (a Classic hub is created empty) has no
 * roster to protect: its first roster counts 0/0 and is the window's
 * baseline, like the guild-creating addon import. Measured, it would flag
 * its own arrival and zero the baseline the next drop is judged against.
 */
async function measureAndDing(
  tx: AddonImportTx,
  guildId: number,
  existing: readonly LoadedRow[],
  match: ClassicRosterMatch,
  members: number,
) {
  const ids = new Set(match.matched.map((m) => m.existingId));
  const check =
    existing.length === 0
      ? FIRST_ROSTER
      : await checkRosterChange(tx, {
          guildId,
          presence: { by: 'id', ids, members },
          order: 'newer',
          actor: CLASSIC_ROSTER_ACTOR,
        });
  const next = match.matched.map((m) => ({
    id: m.existingId,
    level: m.member.level,
  }));
  return { check, dings: levelUpsById(existing, next) };
}

function appliedResult(
  match: ClassicRosterMatch,
  flag: RosterFlag | null,
): ClassicApplyResult {
  return {
    refusal: null,
    updated: match.matched.length,
    inserted: match.unmatched.length,
    departed: match.departedIds.length,
    flag,
  };
}

function refused(refusal: ClassicApplyRefusal): ClassicApplyResult {
  return { refusal, updated: 0, inserted: 0, departed: 0, flag: null };
}

/**
 * Every check passed under the lock: measure, stamp, write, ding, audit. A
 * failed stamp means the lock was bypassed: throw (rolls everything back)
 * rather than commit a half-applied sync.
 */
async function writeRoster(
  tx: AddonImportTx,
  guildId: number,
  firstGuildId: number | null,
  roster: ClassicGuildRoster,
  now: Date,
): Promise<ClassicApplyResult> {
  const existing = await loadExisting(tx, guildId);
  const match = matchClassicRoster(existing, roster.members);
  const members = roster.members.length;
  const { check, dings } = await measureAndDing(
    tx,
    guildId,
    existing,
    match,
    members,
  );
  if (!(await stampGuild(tx, guildId, members, firstGuildId, now))) {
    throw new Error(`Classic roster sync: guild ${guildId} snapshot moved`);
  }
  await writeMembers(tx, guildId, existing, match, now);
  await insertDings({ tx }, guildId, dings, now);
  const counts = {
    members,
    newMembers: match.unmatched.length,
    delta: check.delta,
  };
  await auditRosterChange(tx, guildId, CLASSIC_ROSTER_ACTOR, counts);
  return appliedResult(match, check.flag);
}

/**
 * Apply a mapped, non-empty Classic roster. The caller has already ruled out
 * 404 / 403 / 429 / empty. A refused roster (superseded, stale, D9 guild-id
 * mismatch) writes nothing.
 * @param tx - The sync transaction.
 * @param guild - The hub as it was when the roster was fetched.
 * @param roster - The fetched roster (members + body `guild.id`).
 * @param now - Sync instant T (guild + member stamps share it).
 */
export async function applyClassicRoster(
  tx: AddonImportTx,
  guild: ClassicSyncGuild,
  roster: ClassicGuildRoster,
  now: Date,
): Promise<ClassicApplyResult> {
  await lockGuildName(tx, guild.gameId, guild.region, guild.nameKey);
  const stored = await readLocked(tx, guild.id);
  const refusal = applyRefusal(stored, guild, roster.blizzardGuildId, now);
  if (refusal !== null || stored === null) {
    return refused(refusal ?? { kind: 'superseded' });
  }
  // D9: a hub with no stored Blizzard guild id adopts the body's.
  const firstId =
    stored.blizzardGuildId === null ? roster.blizzardGuildId : null;
  return writeRoster(tx, guild.id, firstId, roster, now);
}
