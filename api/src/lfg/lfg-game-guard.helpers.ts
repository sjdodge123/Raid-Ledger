/**
 * The game guards every `/lfg/:gameId/*` route starts with: load-or-404 for
 * reads (`requireGame`) and writes (`requireVisibleGame`, which also refuses
 * admin-hidden / banned games), plus id-only variants for callers that need
 * only the 404 (ROK-2383). Re-exported from `lfg-query.helpers`.
 */
import { NotFoundException } from '@nestjs/common';
import { and, eq, type SQL } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import { VISIBILITY_FILTER } from '../igdb/igdb-visibility.helpers';
import type { LfgDb } from './lfg-query.helpers';

/**
 * Load a game row or 404 — every `/lfg/:gameId/*` read and write starts here,
 * so an unknown id is a `NotFoundException` about the GAME rather than a
 * missing-route 404 or an FK error further down.
 *
 * @param db - Drizzle handle.
 * @param gameId - Route parameter.
 */
export function requireGame(
  db: LfgDb,
  gameId: number,
): Promise<typeof schema.games.$inferSelect> {
  return loadGameOr404(db, eq(schema.games.id, gameId));
}

/**
 * {@link requireGame} for reads that only need the 404 (ROK-2383 #48): the
 * same `NotFoundException`, but selects `id` alone instead of the whole row.
 *
 * @param db - Drizzle handle.
 * @param gameId - Route parameter.
 */
export function assertGameExists(db: LfgDb, gameId: number): Promise<void> {
  return assertGameIdOr404(db, eq(schema.games.id, gameId));
}

/**
 * {@link requireVisibleGame} for a write that only needs the 404 (ROK-2383):
 * the same `VISIBILITY_FILTER()` and `NotFoundException` — a missing, hidden
 * or banned game is refused identically — but selects `id` alone.
 *
 * @param db - Drizzle handle.
 * @param gameId - Route parameter.
 */
export function assertVisibleGame(db: LfgDb, gameId: number): Promise<void> {
  return assertGameIdOr404(
    db,
    and(eq(schema.games.id, gameId), VISIBILITY_FILTER()),
  );
}

/** 404 unless a game matches `where`; reads the id column only. */
async function assertGameIdOr404(
  db: LfgDb,
  where: SQL | undefined,
): Promise<void> {
  const [game] = await db
    .select({ id: schema.games.id })
    .from(schema.games)
    .where(where)
    .limit(1);
  if (!game) throw new NotFoundException('Game not found');
}

/**
 * {@link requireGame} for the WRITE paths (post, invite, convert): an
 * admin-hidden or banned game 404s exactly like a missing one, so a write can
 * never raise a hand on, invite to, or convert a moderated game — and the
 * response does not reveal that the hidden row exists.
 *
 * @param db - Drizzle handle.
 * @param gameId - Route parameter.
 */
export function requireVisibleGame(
  db: LfgDb,
  gameId: number,
): Promise<typeof schema.games.$inferSelect> {
  return loadGameOr404(
    db,
    and(eq(schema.games.id, gameId), VISIBILITY_FILTER()),
  );
}

/** The first game matching `where`, or a `NotFoundException` about the game. */
async function loadGameOr404(
  db: LfgDb,
  where: SQL | undefined,
): Promise<typeof schema.games.$inferSelect> {
  const [game] = await db.select().from(schema.games).where(where).limit(1);
  if (!game) throw new NotFoundException('Game not found');
  return game;
}
