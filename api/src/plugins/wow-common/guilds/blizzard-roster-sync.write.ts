import { sql } from 'drizzle-orm';
import type { AddonImportTx } from '../addon-import/addon-import-apply.types';
import type { ForeverGuildMember } from '../blizzard-forever-guild.helpers';
import {
  rosterUpdatePatch,
  type ExistingRosterRow,
} from './blizzard-roster-sync.helpers';

/** Rows per UPDATE (6 bind params each, well under Postgres's 65535). */
export const ROSTER_UPDATE_CHUNK = 500;

/** One matched roster row: the stored row and the member it matched. */
export interface MatchedRosterRow {
  row: ExistingRosterRow;
  member: ForeverGuildMember;
}

/**
 * Steps 6–7 UPDATE half — write every matched row's `rosterUpdatePatch` plus
 * `blizzard_seen_at = T` in one `UPDATE … FROM (VALUES …)` per chunk
 * (ROK-2383 #45), inside the caller's guild-locked transaction. A patch that
 * omits `class` / `blizzard_character_id` keeps the stored value (COALESCE),
 * exactly as the old row-at-a-time `.set(patch)` did. Ids are unique: the
 * matcher never hands one stored row to two members.
 */
export async function updateMatchedMembers(
  tx: AddonImportTx,
  matched: readonly MatchedRosterRow[],
  now: Date,
): Promise<void> {
  for (let i = 0; i < matched.length; i += ROSTER_UPDATE_CHUNK) {
    const chunk = matched.slice(i, i + ROSTER_UPDATE_CHUNK);
    await updateChunk(tx, chunk, now);
  }
}

async function updateChunk(
  tx: AddonImportTx,
  chunk: readonly MatchedRosterRow[],
  now: Date,
): Promise<void> {
  if (chunk.length === 0) return;
  const at = now.toISOString();
  const values = sql.join(
    chunk.map(({ row, member }) => valuesTuple(row, member, now)),
    sql`, `,
  );
  await tx.execute(sql`
    UPDATE guild_members AS gm
    SET level = v.level,
        class = COALESCE(v.class, gm.class),
        rank_index = v.rank_index,
        rank_name = v.rank_name,
        blizzard_character_id =
          COALESCE(v.blizzard_character_id, gm.blizzard_character_id),
        last_seen_at = ${at}::timestamptz,
        updated_at = ${at}::timestamptz,
        blizzard_seen_at = ${at}::timestamptz
    FROM (VALUES ${values})
      AS v(id, level, class, rank_index, rank_name, blizzard_character_id)
    WHERE gm.id = v.id
  `);
}

function valuesTuple(
  row: ExistingRosterRow,
  member: ForeverGuildMember,
  now: Date,
) {
  const p = rosterUpdatePatch(row, member, now);
  return sql`(${row.id}::int, ${p.level}::int, ${p.class ?? null}::varchar,
    ${p.rankIndex}::int, ${p.rankName}::varchar,
    ${p.blizzardCharacterId ?? null}::bigint)`;
}
