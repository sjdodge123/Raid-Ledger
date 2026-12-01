/**
 * The per-game write of the IGDB sync's ITAD enrichment phase
 * (`enrichSyncedGamesWithItad`): ROK-2120 itad-id owner skip, ROK-2121 tag
 * change detection, ROK-2383 #14 no-op skip.
 */
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import {
  findOtherItadIdOwner,
  reportDuplicatePair,
} from './games-key-owner.helpers';
import { itadTagsChanged } from './taste-input-change.helpers';
import type { ItadGame, ItadGameInfo } from '../itad/itad.constants';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Outcome of one ITAD enrichment write: 'skipped' (ROK-2120, another row owns
 * the itad id), 'unchanged' (ROK-2383 #14, row already matched — no UPDATE),
 * 'tagsChanged' (ROK-2121) or 'written'.
 */
export type ItadWriteResult =
  | 'skipped'
  | 'unchanged'
  | 'tagsChanged'
  | 'written';

/** Info extracted from ITAD getGameInfo endpoint. */
export interface ItadEnrichInfo {
  /** undefined = info unavailable (rate-limited/error): keep existing tags. */
  tags: string[] | undefined;
  earlyAccess: boolean | undefined;
}

/** The `games` columns the enrichment writes. */
interface ItadValues {
  itadGameId: string;
  itadBoxartUrl: string | null;
  itadTags?: string[];
  earlyAccess?: boolean;
}

/** Fetch tags and earlyAccess via getGameInfo, with safe defaults on failure. */
export async function fetchInfoGracefully(
  getGameInfo: (itadId: string) => Promise<ItadGameInfo | null>,
  itadId: string,
): Promise<ItadEnrichInfo> {
  try {
    const info = await getGameInfo(itadId);
    return { tags: info?.tags ?? [], earlyAccess: info?.earlyAccess };
  } catch {
    return { tags: undefined, earlyAccess: undefined };
  }
}

/**
 * Persist ITAD metadata to a game row. Returns 'skipped' (no write) when
 * another row already holds this itad_game_id — ROK-2120: the pair is reported
 * for the dedup sweep instead of violating games_itad_game_id_unique.
 * 'unchanged' (no write) when the locked row already holds every value
 * (ROK-2383 #14). Else 'tagsChanged' when its ITAD tags changed, compared
 * against the row as locked inside the write — not the start-of-phase
 * snapshot, which an ITAD search upsert may have overwritten since
 * (ROK-2121) — or 'written'.
 */
export async function updateGameWithItadData(
  db: Db,
  gameId: number,
  itadGame: ItadGame,
  info: ItadEnrichInfo,
): Promise<ItadWriteResult> {
  const owner = await findOtherItadIdOwner(db, itadGame.id, gameId);
  if (owner != null) {
    reportDuplicatePair(owner, gameId, 'itad_game_id');
    return 'skipped';
  }
  const values: ItadValues = {
    itadGameId: itadGame.id,
    itadBoxartUrl: itadGame.assets?.boxart ?? null,
  };
  if (info.tags !== undefined) values.itadTags = info.tags;
  if (info.earlyAccess !== undefined) values.earlyAccess = info.earlyAccess;
  return writeItadRow(db, gameId, values, info.tags);
}

/**
 * True only when `row` exists and every written key holds an identical value.
 * Exact JSON compare (jsonb keeps array order), so a reorder, a case change
 * or a null-vs-empty list still writes — any doubt counts as changed.
 */
function itadValuesUnchanged(
  row: Record<string, unknown> | undefined,
  values: ItadValues,
): boolean {
  if (row === undefined) return false;
  return Object.entries(values).every(
    ([key, next]) => JSON.stringify(row[key]) === JSON.stringify(next),
  );
}

/** Lock the row, write the ITAD values unless already there, report whether its tags changed (ROK-2121). */
function writeItadRow(
  db: Db,
  gameId: number,
  values: ItadValues,
  tags: ItadEnrichInfo['tags'],
): Promise<ItadWriteResult> {
  const g = schema.games;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        itadGameId: g.itadGameId,
        itadBoxartUrl: g.itadBoxartUrl,
        itadTags: g.itadTags,
        earlyAccess: g.earlyAccess,
      })
      .from(g)
      .where(eq(g.id, gameId))
      .for('update');
    if (itadValuesUnchanged(row, values)) return 'unchanged';
    await tx.update(g).set(values).where(eq(g.id, gameId));
    return itadTagsChanged(row?.itadTags, tags) ? 'tagsChanged' : 'written';
  });
}
