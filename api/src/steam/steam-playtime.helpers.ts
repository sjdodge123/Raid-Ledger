import { sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';

/** Playtime update entry for a matched Steam game. */
export interface PlaytimeUpdateEntry {
  gameId: number;
  playtimeForever: number;
  playtime2weeks: number | null;
}

/** Max entries per batch UPDATE to keep query size reasonable. */
const BATCH_SIZE = 200;

/**
 * Batch-update playtime for existing Steam game interests.
 * Uses a single UPDATE ... FROM VALUES per batch instead of N individual queries.
 *
 * `steamId` is the SteamID the sync fetched the library for. Every UPDATE
 * re-checks that the user is STILL linked to it, so a sync still in flight
 * when the user unlinks (purge) or swaps accounts writes nothing back
 * (tech-debt 2026-10-27, ROK-1953 review).
 */
export async function updateExistingPlaytime(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
  steamId: string,
  toUpdate: PlaytimeUpdateEntry[],
): Promise<number> {
  if (toUpdate.length === 0) return 0;
  let updated = 0;
  for (let i = 0; i < toUpdate.length; i += BATCH_SIZE) {
    const batch = toUpdate.slice(i, i + BATCH_SIZE);
    updated += await updatePlaytimeBatch(db, userId, steamId, batch);
  }
  return updated;
}

/** Run a single batch UPDATE ... FROM VALUES for a chunk of entries. */
async function updatePlaytimeBatch(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
  steamId: string,
  batch: PlaytimeUpdateEntry[],
): Promise<number> {
  const now = new Date().toISOString();

  // Build a parameterized VALUES list: (game_id, playtime_forever, playtime_2weeks)
  const valueFragments = batch.map(
    (e) =>
      sql`(${e.gameId}::int, ${e.playtimeForever}::int, ${e.playtime2weeks}::int)`,
  );
  const valuesList = sql.join(valueFragments, sql`, `);

  const rows = await db.execute<{ id: number }>(sql`
    UPDATE ${schema.gameInterests} AS gi
    SET
      playtime_forever = v.playtime_forever,
      playtime_2weeks = v.playtime_2weeks,
      last_synced_at = ${now}::timestamptz
    FROM (VALUES ${valuesList}) AS v(game_id, playtime_forever, playtime_2weeks)
    WHERE gi.user_id = ${userId}
      AND gi.game_id = v.game_id
      AND gi.source = 'steam_library'
      AND EXISTS (
        SELECT 1 FROM ${schema.users} AS u
        WHERE u.id = ${userId} AND u.steam_id = ${steamId}
      )
    RETURNING gi.id
  `);

  return rows.length;
}

/**
 * Insert new `steam_library` interests for games the sync found that the user
 * has no row for yet. Returns how many rows were written.
 *
 * Same still-linked guard as `updateExistingPlaytime`, in ONE statement: the
 * `INSERT … SELECT … WHERE EXISTS (… FOR SHARE)` writes nothing unless the user
 * is still linked to `steamId`. The `FOR SHARE` makes a concurrent unlink or
 * account swap wait for this insert (and, if it committed first, re-checks the
 * new `steam_id`), so a stale sync cannot add the old account's games
 * (tech-debt L3871, ROK-2428). This writes `game_interests`, never `games`.
 */
export async function insertNewInterests(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
  steamId: string,
  toInsert: PlaytimeUpdateEntry[],
): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
    const batch = toInsert.slice(i, i + BATCH_SIZE);
    inserted += await insertInterestsBatch(db, userId, steamId, batch);
  }
  return inserted;
}

/** Run a single guarded INSERT … SELECT … FROM VALUES for a chunk of entries. */
async function insertInterestsBatch(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
  steamId: string,
  batch: PlaytimeUpdateEntry[],
): Promise<number> {
  const now = new Date().toISOString();
  const valuesList = sql.join(
    batch.map(
      (e) =>
        sql`(${e.gameId}::int, ${e.playtimeForever}::int, ${e.playtime2weeks}::int)`,
    ),
    sql`, `,
  );
  const rows = await db.execute<{ id: number }>(sql`
    INSERT INTO ${schema.gameInterests}
      (user_id, game_id, source, playtime_forever, playtime_2weeks, last_synced_at)
    SELECT ${userId}::int, v.game_id, 'steam_library', v.playtime_forever,
      v.playtime_2weeks, ${now}::timestamptz
    FROM (VALUES ${valuesList}) AS v(game_id, playtime_forever, playtime_2weeks)
    WHERE EXISTS (
      SELECT 1 FROM ${schema.users} AS u
      WHERE u.id = ${userId} AND u.steam_id = ${steamId}
      FOR SHARE
    )
    ON CONFLICT DO NOTHING
    RETURNING id
  `);
  return rows.length;
}
