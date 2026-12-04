/**
 * Shared fixtures for the ROK-2396 integration specs: the 0328 rollup backfill
 * and the auto-heart read that relies on it. Every helper takes the test db so
 * both specs seed users, games and sessions the same way.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';

type Db = PostgresJsDatabase<typeof schema>;

const MIGRATION = join(
  __dirname,
  '../../drizzle/migrations/0328_game_activity_rollup_backfill.sql',
);

/** The 0328 migration text, run verbatim by the specs. */
export const BACKFILL_SQL = readFileSync(MIGRATION, 'utf8');

/** Run the 0328 backfill against the test database. */
export async function runBackfill(db: Db): Promise<void> {
  await db.execute(sql.raw(BACKFILL_SQL));
}

/** Insert a user tagged for ROK-2396 and return its id. */
export async function insertUser(db: Db, tag: string): Promise<number> {
  const [u] = nonEmpty(
    await db
      .insert(schema.users)
      .values({ discordId: `d:2396-${tag}`, username: `u2396-${tag}` })
      .returning({ id: schema.users.id }),
    tag,
  );
  return u.id;
}

/** Insert a game tagged for ROK-2396 and return its id. */
export async function insertGame(db: Db, tag: string): Promise<number> {
  const [g] = nonEmpty(
    await db
      .insert(schema.games)
      .values({ name: `ROK-2396 ${tag}`, slug: `rok-2396-${tag}` })
      .returning({ id: schema.games.id }),
    tag,
  );
  return g.id;
}

/** A closed session, or an open one (no end, no duration) when `open`. */
export async function insertSession(
  db: Db,
  userId: number,
  gameId: number | null,
  iso: string,
  seconds: number,
  open = false,
): Promise<void> {
  const startedAt = new Date(iso);
  await db.insert(schema.gameActivitySessions).values({
    userId,
    gameId,
    discordActivityName: 'rok-2396 activity',
    startedAt,
    endedAt: open ? null : new Date(startedAt.getTime() + seconds * 1000),
    durationSeconds: open ? null : seconds,
  });
}
