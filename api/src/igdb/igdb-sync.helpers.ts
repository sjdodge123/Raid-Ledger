import { Logger } from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../drizzle/schema';
import {
  IGDB_CONFIG,
  ADULT_THEME_IDS,
  type IgdbApiGame,
} from './igdb.constants';
import { delay } from './igdb-api.helpers';
import { upsertGamesFromApi } from './igdb-upsert.helpers';
import {
  findOtherItadIdOwner,
  reportDuplicatePair,
} from './games-key-owner.helpers';
import { itadTagsChanged } from './taste-input-change.helpers';
import type { ItadGame, ItadGameInfo } from '../itad/itad.constants';

const logger = new Logger('IgdbSyncHelpers');

/**
 * Non-hidden, non-banned rows with an IGDB id. ROK-1715: an igdb-less row
 * (seed, ITAD) has nothing to refresh, and its NULL joined as an empty slot —
 * `where id = (1,,2)` — would poison its whole 10-row batch.
 */
function selectRefreshableGames(db: PostgresJsDatabase<typeof schema>) {
  return db
    .select({ igdbId: schema.games.igdbId })
    .from(schema.games)
    .where(
      and(
        eq(schema.games.hidden, false),
        eq(schema.games.banned, false),
        isNotNull(schema.games.igdbId),
      ),
    );
}

const MAX_BATCH_ATTEMPTS = 2;
const BATCH_RETRY_DELAY_MS = 1000;

/** Games per IGDB refresh query (IGDB caps `limit` at 500) — ROK-2383 #16. */
export const REFRESH_BATCH_SIZE = 50;

/** Per-call IGDB timeout for refresh batches (EXPANDED_FIELDS bodies are big). */
export const IGDB_REFRESH_TIMEOUT_MS = 10_000;

/** Timeout, network failure or IGDB 5xx — a second try usually lands. */
function isTransientIgdbError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  if (err instanceof TypeError && err.message === 'fetch failed') return true;
  return /IGDB API error 5\d\d/.test(err.message);
}

/** One batch query, retried once after a short backoff on a transient error. */
async function queryBatchWithRetry(
  queryIgdb: (body: string) => Promise<IgdbApiGame[]>,
  body: string,
): Promise<IgdbApiGame[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await queryIgdb(body);
    } catch (err) {
      if (attempt >= MAX_BATCH_ATTEMPTS || !isTransientIgdbError(err)) {
        throw err;
      }
      await delay(BATCH_RETRY_DELAY_MS * attempt);
    }
  }
}

/**
 * Refresh existing non-hidden, non-banned games that have an IGDB id, in batches.
 * @param db - Database connection
 * @param queryIgdb - Function to execute IGDB queries
 * @param adultThemeFilter - APICALYPSE adult theme filter string
 * @param onGameChanged - ROK-1082: fired per upserted row so the caller can
 *                        enqueue a game-taste-vector recompute for that id.
 * @returns Number of games refreshed
 */
export async function refreshExistingGames(
  db: PostgresJsDatabase<typeof schema>,
  queryIgdb: (body: string, timeoutMs?: number) => Promise<IgdbApiGame[]>,
  adultThemeFilter: string,
  onGameChanged?: (gameId: number) => void,
): Promise<number> {
  let refreshed = 0;
  const games = await selectRefreshableGames(db);
  if (games.length === 0) return 0;

  for (let i = 0; i < games.length; i += REFRESH_BATCH_SIZE) {
    const ids = games
      .slice(i, i + REFRESH_BATCH_SIZE)
      .map((g) => g.igdbId)
      .join(',');
    try {
      const apiGames = await queryBatchWithRetry(
        (body) => queryIgdb(body, IGDB_REFRESH_TIMEOUT_MS),
        `fields ${IGDB_CONFIG.EXPANDED_FIELDS}; where id = (${ids})${adultThemeFilter}; limit ${REFRESH_BATCH_SIZE};`,
      );
      await upsertGamesFromApi(db, apiGames, onGameChanged);
      refreshed += apiGames.length;
    } catch (err) {
      logger.warn(`Failed to refresh batch at index ${i}: ${err}`);
    }
    await delay(250);
  }

  return refreshed;
}

/**
 * Discover popular multiplayer games from IGDB.
 * @param db - Database connection
 * @param queryIgdb - Function to execute IGDB queries
 * @param adultThemeFilter - APICALYPSE adult theme filter string
 * @param onGameChanged - ROK-1082: fired per upserted row so the caller can
 *                        enqueue a game-taste-vector recompute for that id.
 * @returns Number of games discovered
 */
export async function discoverPopularGames(
  db: PostgresJsDatabase<typeof schema>,
  queryIgdb: (body: string) => Promise<IgdbApiGame[]>,
  adultThemeFilter: string,
  onGameChanged?: (gameId: number) => void,
): Promise<number> {
  try {
    const popular = await queryIgdb(
      `fields ${IGDB_CONFIG.EXPANDED_FIELDS}; ` +
        `where game_modes = (2,3,5) & rating_count > 10${adultThemeFilter}; ` +
        `sort total_rating desc; limit 100;`,
    );
    await upsertGamesFromApi(db, popular, onGameChanged);
    return popular.length;
  } catch (err) {
    logger.warn(`Failed to discover popular games: ${err}`);
    return 0;
  }
}

/**
 * Clear discovery cache from Redis after sync.
 * @param redis - Redis client
 */
export async function clearDiscoveryCache(redis: Redis): Promise<void> {
  try {
    const keys = await redis.keys('games:discover:*');
    if (keys.length > 0) await redis.del(...keys);
  } catch {
    // Non-fatal
  }
}

/**
 * Build the APICALYPSE adult theme filter string.
 * @param adultFilterEnabled - Whether adult filter is active
 * @returns Filter string for APICALYPSE queries
 */
export function buildAdultThemeFilter(adultFilterEnabled: boolean): string {
  return adultFilterEnabled
    ? ` & themes != (${ADULT_THEME_IDS.join(',')})`
    : '';
}

/**
 * Enrich games that have a Steam App ID with ITAD metadata.
 * Re-enriches ALL games every sync (no skip for already-enriched).
 * @param db - Database connection
 * @param lookupBySteamAppId - Function to look up ITAD game by Steam App ID
 * @param getGameInfo - Function to fetch full game info (including tags) by ITAD ID
 * @param onGameChanged - ROK-1082: fired per update whose ITAD tags changed
 *                        (ROK-2121) so the caller can enqueue a recompute.
 * @returns Number of successfully enriched games
 */
export async function enrichSyncedGamesWithItad(
  db: PostgresJsDatabase<typeof schema>,
  lookupBySteamAppId: (appId: number) => Promise<ItadGame | null>,
  getGameInfo: (itadId: string) => Promise<ItadGameInfo | null>,
  onGameChanged?: (gameId: number) => void,
): Promise<number> {
  const games = await db
    .select({ id: schema.games.id, steamAppId: schema.games.steamAppId })
    .from(schema.games)
    .where(isNotNull(schema.games.steamAppId));

  if (games.length === 0) return 0;

  let enriched = 0;
  for (const game of games) {
    try {
      const itadGame = await lookupBySteamAppId(game.steamAppId!);
      if (!itadGame) continue;
      const info = await fetchInfoGracefully(getGameInfo, itadGame.id);
      // ROK-2120: skipped when another row holds the itad id.
      // ROK-2121: only a tag change moves the taste vector.
      const result = await updateGameWithItadData(db, game.id, itadGame, info);
      if (result === 'skipped') continue;
      if (result === 'tagsChanged') onGameChanged?.(game.id);
      enriched++;
    } catch (err) {
      logger.warn(`ITAD enrichment failed for game ${game.id}: ${err}`);
    }
  }
  return enriched;
}

/** Outcome of one ITAD enrichment write (ROK-2120 skip, ROK-2121 tag change). */
type ItadWriteResult = 'skipped' | 'tagsChanged' | 'written';

/** Info extracted from ITAD getGameInfo endpoint. */
interface ItadEnrichInfo {
  /** undefined = info unavailable (rate-limited/error): keep existing tags. */
  tags: string[] | undefined;
  earlyAccess: boolean | undefined;
}

/** Fetch tags and earlyAccess via getGameInfo, with safe defaults on failure. */
async function fetchInfoGracefully(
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
 * for the dedup sweep instead of violating games_itad_game_id_unique. Else
 * 'tagsChanged' when its ITAD tags changed, compared against the row as locked
 * inside the write — not the start-of-phase snapshot, which an ITAD search
 * upsert may have overwritten since (ROK-2121) — or 'written'.
 */
async function updateGameWithItadData(
  db: PostgresJsDatabase<typeof schema>,
  gameId: number,
  itadGame: ItadGame,
  info: ItadEnrichInfo,
): Promise<ItadWriteResult> {
  const owner = await findOtherItadIdOwner(db, itadGame.id, gameId);
  if (owner != null) {
    reportDuplicatePair(owner, gameId, 'itad_game_id');
    return 'skipped';
  }
  const values: Record<string, unknown> = {
    itadGameId: itadGame.id,
    itadBoxartUrl: itadGame.assets?.boxart ?? null,
  };
  if (info.tags !== undefined) values.itadTags = info.tags;
  if (info.earlyAccess !== undefined) {
    values.earlyAccess = info.earlyAccess;
  }
  return writeItadRow(db, gameId, values, info.tags);
}

/** Lock the row, write the ITAD values, report whether its tags changed (ROK-2121). */
function writeItadRow(
  db: PostgresJsDatabase<typeof schema>,
  gameId: number,
  values: Record<string, unknown>,
  tags: ItadEnrichInfo['tags'],
): Promise<ItadWriteResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ itadTags: schema.games.itadTags })
      .from(schema.games)
      .where(eq(schema.games.id, gameId))
      .for('update');
    await tx
      .update(schema.games)
      .set(values)
      .where(eq(schema.games.id, gameId));
    return itadTagsChanged(row?.itadTags, tags) ? 'tagsChanged' : 'written';
  });
}
