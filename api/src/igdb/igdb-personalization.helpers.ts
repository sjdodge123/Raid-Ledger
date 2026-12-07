/**
 * ROK-1314 — viewer personalization for the `GameDetailDto` routes
 * (`GET /games/search`, `/games/discover`, `/games/:id`).
 *
 * Those routes are public and carry an `OptionalJwtGuard`, so the viewer may
 * be absent. Spec §4.5: anonymous ⇒ both flags explicitly `false`, never
 * `undefined`, never a 401. The lookup is skipped entirely when there is no
 * viewer, and is a single batched read otherwise (no N+1).
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type {
  GameDetailDto,
  GameDiscoverRowDto,
  GameDiscoverResponseDto,
} from '@raid-ledger/contract';
import * as schema from '../drizzle/schema';
import {
  loadViewerInterests,
  viewerFlagsFor,
} from '../lineups/viewer-interests.helpers';
import {
  loadGameAggregates,
  aggregatesFor,
} from '../lineups/game-aggregates.helpers';
import { buildDiscoverCategories } from './igdb-discover.helpers';
import { buildDiscoverRows } from './igdb-discover-merge.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/** The `req.user` shape an `OptionalJwtGuard`-protected route receives. */
export interface OptionalViewer {
  user?: { id: number; deactivatedAt?: Date | null } | null;
}

/** Read the viewer id off an optionally-authenticated request. */
export function viewerIdOf(req: OptionalViewer | undefined): number | null {
  return req?.user?.id ?? null;
}

/**
 * Overlay the community aggregates AND the viewer's own flags onto a flat list
 * of game DTOs. Returns copies; the input is not mutated.
 *
 * The aggregates load for EVERY caller, authenticated or not — AC4 requires an
 * anonymous visitor to still see `N own`. Only the two personalization flags
 * depend on a viewer, and `loadViewerInterests` self-guards on a null one
 * (empty map, no query), so anonymous keeps the explicit `false` that
 * `mapDbRowToDetail` seeds.
 */
export async function personalizeGames<T extends GameDetailDto>(
  db: Db,
  viewerId: number | null,
  games: T[],
): Promise<T[]> {
  if (games.length === 0) return games;
  const ids = games.map((g) => g.id);
  const [flags, aggregates] = await Promise.all([
    loadViewerInterests(db, viewerId, ids),
    loadGameAggregates(db, ids),
  ]);
  return games.map((g) => ({
    ...g,
    ...aggregatesFor(aggregates, g.id),
    ...viewerFlagsFor(flags, g.id),
  }));
}

/**
 * Overlay viewer flags across every game in every discover row with ONE
 * batched lookup spanning all rows (rows share games, so per-row queries
 * would be both an N+1 and redundant).
 */
export async function personalizeDiscoverRows(
  db: Db,
  viewerId: number | null,
  rows: GameDiscoverRowDto[],
): Promise<GameDiscoverRowDto[]> {
  if (rows.length === 0) return rows;
  const gameIds = [...new Set(rows.flatMap((r) => r.games.map((g) => g.id)))];
  const [flags, aggregates] = await Promise.all([
    loadViewerInterests(db, viewerId, gameIds),
    loadGameAggregates(db, gameIds),
  ]);
  return rows.map((row) => ({
    ...row,
    games: row.games.map((g) => ({
      ...g,
      ...aggregatesFor(aggregates, g.id),
      ...viewerFlagsFor(flags, g.id),
    })),
  }));
}

/** The `IgdbService` surface the discover row builder needs. */
interface DiscoverDeps {
  database: Db;
  redisClient: Parameters<typeof buildDiscoverRows>[2];
  config: { DISCOVER_CACHE_TTL: number };
}

/**
 * Build the `/games/discover` payload and overlay the viewer's badge flags.
 * Personalization happens AFTER the shared cache read so one viewer's flags
 * can never be served to another out of the discover cache.
 */
export async function buildPersonalizedDiscover(
  service: DiscoverDeps,
  viewerId: number | null,
  includeAiRows: boolean,
): Promise<GameDiscoverResponseDto> {
  const rows = await buildDiscoverRows(
    buildDiscoverCategories(),
    service.database,
    service.redisClient,
    service.config.DISCOVER_CACHE_TTL,
    includeAiRows,
  );
  return {
    rows: await personalizeDiscoverRows(service.database, viewerId, rows),
  };
}
