/**
 * Helpers for event lookup queries (findOne, findByIds).
 */
import { eq, sql, and, inArray, notInArray } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { NotFoundException } from '@nestjs/common';
import { INACTIVE_SIGNUP_STATUSES } from './signup-status.constants';

/**
 * ROK-1893 P4: the five hub columns an event row carries — enough to map a
 * visible hub ref without a second query.
 */
export type EventHubJoin = Pick<
  typeof schema.guilds.$inferSelect,
  'id' | 'name' | 'kind' | 'status' | 'hiddenAt'
>;

/** Select shape for {@link EventHubJoin} — pair with `joinEventHub`. */
export const eventHubColumns = {
  id: schema.guilds.id,
  name: schema.guilds.name,
  kind: schema.guilds.kind,
  status: schema.guilds.status,
  hiddenAt: schema.guilds.hiddenAt,
};

/** ROK-2380 (#11): the creator columns `mapEventToResponse` reads. */
export const eventCreatorColumns = {
  id: schema.users.id,
  username: schema.users.username,
  avatar: schema.users.avatar,
  discordId: schema.users.discordId,
  customAvatarUrl: schema.users.customAvatarUrl,
};

/** ROK-2380 (#11): the game columns `mapEventToResponse` reads. */
export const eventGameColumns = {
  id: schema.games.id,
  name: schema.games.name,
  slug: schema.games.slug,
  coverUrl: schema.games.coverUrl,
  hasRoles: schema.games.hasRoles,
};

/** A creator row narrowed to {@link eventCreatorColumns}. */
export type EventCreatorJoin = Pick<
  typeof schema.users.$inferSelect,
  keyof typeof eventCreatorColumns
>;

/** A game row narrowed to {@link eventGameColumns}. */
export type EventGameJoin = Pick<
  typeof schema.games.$inferSelect,
  keyof typeof eventGameColumns
>;

/** Join condition: the event's tagged hub (`events.guild_id`). */
export const eventHubJoinOn = eq(schema.events.guildId, schema.guilds.id);

/**
 * A signup that still holds a place (bench included). Shared by every event
 * signup count and the list's signup preview (ROK-2380), so they agree.
 */
export const activeSignup = notInArray(schema.eventSignups.status, [
  ...INACTIVE_SIGNUP_STATUSES,
]);

/**
 * The event's active-signup count as a correlated subquery. ROK-2380 (#10):
 * the list uses it too instead of aggregating the whole `event_signups`
 * table on every page.
 */
export const eventSignupCount = sql<number>`coalesce((
        SELECT count(*) FROM event_signups WHERE event_id = ${schema.events.id} AND ${activeSignup}
      ), 0)`;

/** Row shape returned by event queries with joined data. */
export type EventRow = {
  events: typeof schema.events.$inferSelect;
  users: EventCreatorJoin | null;
  games: EventGameJoin | null;
  guilds: EventHubJoin | null;
  signupCount: number;
};

/** Fetches a single event with creator/game joins, or throws. */
export async function findOneEvent(
  db: PostgresJsDatabase<typeof schema>,
  id: number,
): Promise<EventRow> {
  const results = await db
    .select({
      events: schema.events,
      users: eventCreatorColumns,
      games: eventGameColumns,
      guilds: eventHubColumns,
      signupCount: eventSignupCount,
    })
    .from(schema.events)
    .leftJoin(schema.users, eq(schema.events.creatorId, schema.users.id))
    .leftJoin(schema.games, eq(schema.events.gameId, schema.games.id))
    .leftJoin(schema.guilds, eventHubJoinOn)
    .where(eq(schema.events.id, id))
    .limit(1);
  const [row] = results;
  if (row === undefined) {
    throw new NotFoundException(`Event with ID ${id} not found`);
  }
  return row;
}

/** Builds a signup count subquery filtered by the given event IDs. */
function buildSignupCountSubquery(
  db: PostgresJsDatabase<typeof schema>,
  ids: number[],
) {
  return db
    .select({
      eventId: schema.eventSignups.eventId,
      count: sql<number>`count(*)`.as('signup_count'),
    })
    .from(schema.eventSignups)
    .where(and(inArray(schema.eventSignups.eventId, ids), activeSignup))
    .groupBy(schema.eventSignups.eventId)
    .as('signup_counts');
}

/** Fetches multiple events by IDs with creator/game joins. */
export async function findEventsByIds(
  db: PostgresJsDatabase<typeof schema>,
  ids: number[],
): Promise<EventRow[]> {
  if (ids.length === 0) return [];
  const sq = buildSignupCountSubquery(db, ids);
  return db
    .select({
      events: schema.events,
      users: eventCreatorColumns,
      games: eventGameColumns,
      guilds: eventHubColumns,
      signupCount: sql<number>`coalesce(${sq.count}, 0)`,
    })
    .from(schema.events)
    .leftJoin(schema.users, eq(schema.events.creatorId, schema.users.id))
    .leftJoin(schema.games, eq(schema.events.gameId, schema.games.id))
    .leftJoin(schema.guilds, eventHubJoinOn)
    .leftJoin(sq, eq(schema.events.id, sq.eventId))
    .where(inArray(schema.events.id, ids));
}

/** Throws NotFoundException if the event does not exist. */
export async function assertEventExists(
  db: PostgresJsDatabase<typeof schema>,
  id: number,
): Promise<void> {
  const [row] = await db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(eq(schema.events.id, id))
    .limit(1);
  if (!row) throw new NotFoundException(`Event with ID ${id} not found`);
}
