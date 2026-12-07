/**
 * Query helpers for UsersService.
 * Extracted from users.service.ts for file size compliance (ROK-711).
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, sql, asc, and, gte, gt, inArray, type SQL } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import type {
  ActivityPeriod,
  GameActivityEntryDto,
  UserRole,
} from '@raid-ledger/contract';
import { buildWordMatchFilters } from '../common/search.util';
import {
  mergeActivityWithSteam,
  querySteamPlaytime,
} from './users-steam-query.helpers';
import { HEART_SOURCES } from '../igdb/igdb-interest.helpers';
import {
  queryActivityAllTime,
  queryActivityForPeriod,
} from './users-activity-rollup-query.helpers';
import { activeUsersFilter } from './users-active.helpers';
import { USER_LIST_COLUMNS, type UserListResult } from './users-list-columns';
import { defined } from '../common/defined.helpers';
import type { ShowActivityViewer } from './show-activity-sql.helpers';
import { steamFilterPrivacyCondition } from './users-steam-filter-privacy.helpers';

/** Build search conditions from a search string. */
function buildSearchCondition(search?: string) {
  const filters = search
    ? buildWordMatchFilters(schema.users.username, search)
    : [];
  return filters.length > 0 ? and(...filters) : undefined;
}

/** SQL expression for distinct user count in game interest queries (::int for consistent typing with igdb-interest.helpers). */
const DISTINCT_USER_COUNT = sql<number>`count(distinct ${schema.gameInterests.userId})::int`;

/** Steam playtime / play-history conditions (ROK-821). */
function playConditions(playtimeMin?: number, playHistory?: string): SQL[] {
  const out: SQL[] = [];
  if (playtimeMin && playtimeMin > 0) {
    out.push(gte(schema.gameInterests.playtimeForever, playtimeMin));
  }
  if (playHistory === 'played_recently') {
    out.push(gt(schema.gameInterests.playtime2weeks, 0));
  } else if (playHistory === 'played_ever') {
    out.push(gt(schema.gameInterests.playtimeForever, 0));
  }
  return out;
}

/**
 * Interest sources to scan when the caller picked none (ROK-2404). Playtime
 * and play history live only on `steam_library` rows, which the heart
 * allowlist excludes — so a playtime/play-history filter with no source
 * defaults to the Steam library instead of returning nobody.
 */
function defaultSourceList(
  playtimeMin?: number,
  playHistory?: string,
): string[] {
  const steamOnly =
    (playtimeMin ?? 0) > 0 ||
    playHistory === 'played_recently' ||
    playHistory === 'played_ever';
  return steamOnly ? ['steam_library'] : HEART_SOURCES;
}

/**
 * Build WHERE conditions for game interest queries (ROK-821: multi-source,
 * playtime, playHistory, role). ROK-2332: Steam-derived filters drop
 * members whose show_activity is off, unless `viewer` is an admin or them.
 */
function buildGameInterestConditions(
  gameId: number,
  search: string | undefined,
  sources?: string[],
  playtimeMin?: number,
  playHistory?: string,
  role?: string,
  viewer?: ShowActivityViewer,
) {
  const sourceList =
    sources && sources.length > 0
      ? sources
      : defaultSourceList(playtimeMin, playHistory);
  const filters = { sources, playtimeMin, playHistory };
  return and(
    eq(schema.gameInterests.gameId, gameId),
    activeUsersFilter(),
    inArray(schema.gameInterests.source, sourceList),
    ...playConditions(playtimeMin, playHistory),
    role ? eq(schema.users.role, role as UserRole) : undefined,
    buildSearchCondition(search),
    steamFilterPrivacyCondition(filters, viewer),
  );
}

/** Find all users filtered by gameId (users interested in the game, ROK-821). */
export async function findAllByGame(
  db: PostgresJsDatabase<typeof schema>,
  page: number,
  limit: number,
  search: string | undefined,
  gameId: number,
  sources?: string[],
  playtimeMin?: number,
  playHistory?: string,
  role?: string,
  viewer?: ShowActivityViewer,
): Promise<UserListResult> {
  const offset = (page - 1) * limit;
  const where = buildGameInterestConditions(
    gameId,
    search,
    sources,
    playtimeMin,
    playHistory,
    role,
    viewer,
  );
  const join = eq(schema.gameInterests.userId, schema.users.id);
  return queryGameInterestResults(db, where, join, offset, limit);
}

/** Execute count + data queries for game interest filters. */
async function queryGameInterestResults(
  db: PostgresJsDatabase<typeof schema>,
  where: ReturnType<typeof and>,
  join: ReturnType<typeof eq>,
  offset: number,
  limit: number,
): Promise<UserListResult> {
  const [countResult] = await db
    .select({ count: DISTINCT_USER_COUNT })
    .from(schema.gameInterests)
    .innerJoin(schema.users, join)
    .where(where);
  const rows = await db
    .selectDistinctOn([schema.users.id], USER_LIST_COLUMNS)
    .from(schema.gameInterests)
    .innerJoin(schema.users, join)
    .where(where)
    .orderBy(schema.users.id, asc(schema.users.username))
    .limit(limit)
    .offset(offset);
  const total = Number(defined(countResult, 'user count row').count);
  return { data: rows, total };
}

/** Total row count of the users table (backs UsersService.count's cache). */
export async function countAllUsers(
  db: PostgresJsDatabase<typeof schema>,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.users);
  return Number(defined(row, 'user count row').count);
}

/** Build combined search + role WHERE condition (ROK-821). Always filters deactivated (ROK-1260). */
function buildUserListConditions(search?: string, role?: string) {
  const roleCond = role ? eq(schema.users.role, role as UserRole) : undefined;
  return and(activeUsersFilter(), buildSearchCondition(search), roleCond);
}

/** Find all users (no game filter, ROK-821: optional role filter). */
export async function findAllUsers(
  db: PostgresJsDatabase<typeof schema>,
  page: number,
  limit: number,
  search?: string,
  role?: string,
): Promise<UserListResult> {
  const offset = (page - 1) * limit;
  const conditions = buildUserListConditions(search, role);
  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.users)
    .where(conditions);
  const rows = await db
    .select(USER_LIST_COLUMNS)
    .from(schema.users)
    .where(conditions)
    .orderBy(asc(schema.users.username))
    .limit(limit)
    .offset(offset);
  const total = Number(defined(countResult, 'user count row').count);
  return { data: rows, total };
}

/** Find all users with role information for admin panel. */
export async function findAllWithRolesQuery(
  db: PostgresJsDatabase<typeof schema>,
  page: number,
  limit: number,
  search?: string,
) {
  const offset = (page - 1) * limit;
  const conditions = buildSearchCondition(search);
  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.users)
    .where(conditions);
  const rows = await db
    .select({
      ...USER_LIST_COLUMNS,
      role: schema.users.role,
      createdAt: schema.users.createdAt,
      deactivatedAt: schema.users.deactivatedAt,
      kickedAt: schema.users.kickedAt,
      bannedAt: schema.users.bannedAt,
    })
    .from(schema.users)
    .where(conditions)
    .orderBy(asc(schema.users.username))
    .limit(limit)
    .offset(offset);
  const total = Number(defined(countResult, 'user count row').count);
  return { data: rows, total };
}

/** Find the first admin user (for fallback assignments). */
export async function findAdminUser(
  db: PostgresJsDatabase<typeof schema>,
): Promise<{ id: number } | undefined> {
  return db.query.users.findFirst({
    where: eq(schema.users.role, 'admin'),
    columns: { id: true },
  });
}

/** Correlated subquery: Steam playtime in seconds for a game (ROK-805). */
function playtimeSubquery(userId: number) {
  return sql<number | null>`(
    SELECT ${schema.gameInterests.playtimeForever} * 60
    FROM ${schema.gameInterests}
    WHERE ${schema.gameInterests.userId} = ${userId}
      AND ${schema.gameInterests.gameId} = ${schema.games.id}
      AND ${schema.gameInterests.source} = 'steam_library'
    LIMIT 1
  )`;
}

/** Base columns for hearted game queries (static, no userId dependency). */
const HEARTED_GAME_BASE_COLUMNS = {
  id: schema.games.id,
  igdbId: schema.games.igdbId,
  name: schema.games.name,
  slug: schema.games.slug,
  coverUrl: schema.games.coverUrl,
} as const;

/** Fetch hearted games — only manual/discord/steam sources (ROK-754, ROK-779, ROK-805). */
export async function fetchHeartedGames(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
  page: number,
  limit: number,
) {
  const offset = (page - 1) * limit;
  const whereClause = and(
    eq(schema.gameInterests.userId, userId),
    inArray(schema.gameInterests.source, HEART_SOURCES),
  );
  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.gameInterests)
    .where(whereClause);
  const rows = await db
    .select({
      ...HEARTED_GAME_BASE_COLUMNS,
      playtimeSeconds: playtimeSubquery(userId),
    })
    .from(schema.gameInterests)
    .innerJoin(schema.games, eq(schema.gameInterests.gameId, schema.games.id))
    .where(whereClause)
    .orderBy(asc(schema.games.name))
    .limit(limit)
    .offset(offset);
  const total = Number(defined(countResult, 'user count row').count);
  return { data: rows, total };
}

/** Fetch game activity entries for a user. */
export async function fetchGameActivity(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
  period: ActivityPeriod,
  requesterId?: number,
): Promise<GameActivityEntryDto[]> {
  if (requesterId !== userId) {
    const pref = await db.query.userPreferences.findFirst({
      where: and(
        eq(schema.userPreferences.userId, userId),
        eq(schema.userPreferences.key, 'show_activity'),
      ),
    });
    if (pref && pref.value === false) return [];
  }

  const [discordRows, steamRows] = await Promise.all([
    period === 'all'
      ? queryActivityAllTime(db, userId)
      : queryActivityForPeriod(db, userId, period),
    querySteamPlaytime(db, userId),
  ]);

  return mergeActivityWithSteam(discordRows, steamRows, period);
}
