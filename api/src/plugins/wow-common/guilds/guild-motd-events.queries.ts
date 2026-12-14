/**
 * ROK-2458 — reads behind the MOTD-follows-events composer (no access logic).
 * Only events tagged to the guild (`guildEvents`) ever qualify; the per-role
 * counts mirror `isEventAtCapacity` (non-bench assignments joined on the
 * signup in the event; a NULL role is not counted, as in SQL `!= 'bench'`).
 */
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import { rosterJoinOnSignupInEvent } from '../../../events/roster-assignment-scope.helpers';
import { guildEvents } from './guild-raids.queries';
import type { Db } from './guild-ingame-text.queries';
import { MOTD_WINDOW_DAYS } from './guild-motd-compose.helpers';

/** A db or a transaction — only `select` is used. */
export type MotdReader = Pick<Db, 'select'>;

const { events, eventSignups, rosterAssignments, guilds, guildProfiles } =
  schema;

/** Upper bound on events read per guild (spec §1). */
export const MOTD_EVENTS_LIMIT = 100;
const DAY_MS = 86_400_000;
const at = (d: Date): SQL => sql`${d.toISOString()}::timestamp`;
const starts = sql`lower(${events.duration})`;

export interface MotdEventRow {
  id: number;
  title: string;
  duration: [Date, Date];
  slotConfig: unknown;
  maxAttendees: number | null;
}

/** Tagged to the guild, not cancelled/placeholder, not ad-hoc, starting in (now, now + 7 days], soonest first. */
export function findMotdEvents(
  db: MotdReader,
  guildId: number,
  now: Date,
): Promise<MotdEventRow[]> {
  const until = new Date(now.getTime() + MOTD_WINDOW_DAYS * DAY_MS);
  return db
    .select({
      id: events.id,
      title: events.title,
      duration: events.duration,
      slotConfig: events.slotConfig,
      maxAttendees: events.maxAttendees,
    })
    .from(events)
    .where(
      and(
        guildEvents(guildId),
        eq(events.isAdHoc, false),
        sql`${starts} > ${at(now)}`,
        sql`${starts} <= ${at(until)}`,
      ),
    )
    .orderBy(asc(starts), asc(events.id))
    .limit(MOTD_EVENTS_LIMIT);
}

/** eventId → (role → occupied non-bench slots), batched for many events. */
export async function countOccupiedRoles(
  db: MotdReader,
  eventIds: readonly number[],
): Promise<Map<number, Map<string, number>>> {
  const out = new Map<number, Map<string, number>>();
  if (eventIds.length === 0) return out;
  const rows = await db
    .select({
      eventId: eventSignups.eventId,
      role: rosterAssignments.role,
      n: sql<number>`count(*)::int`,
    })
    .from(eventSignups)
    .innerJoin(rosterAssignments, rosterJoinOnSignupInEvent())
    .where(
      and(
        inArray(eventSignups.eventId, [...eventIds]),
        sql`${rosterAssignments.role} != 'bench'`,
      ),
    )
    .groupBy(eventSignups.eventId, rosterAssignments.role);
  for (const r of rows) {
    if (r.role === null) continue;
    const roles = out.get(r.eventId) ?? new Map<string, number>();
    roles.set(r.role, Number(r.n));
    out.set(r.eventId, roles);
  }
  return out;
}

export interface MotdSettingsRow {
  kind: string;
  followsEvents: boolean;
  opener: string | null;
  timezone: string | null;
}

/** The guild's kind + MOTD settings; null when the guild does not exist (no profile row = off). */
export async function findMotdSettings(
  db: MotdReader,
  guildId: number,
): Promise<MotdSettingsRow | null> {
  const [row] = await db
    .select({
      kind: guilds.kind,
      followsEvents: sql<boolean>`coalesce(${guildProfiles.motdFollowsEvents}, false)`,
      opener: guildProfiles.motdEventsOpener,
      timezone: guildProfiles.timezone,
    })
    .from(guilds)
    .leftJoin(guildProfiles, eq(guildProfiles.guildId, guilds.id))
    .where(eq(guilds.id, guildId));
  return row ?? null;
}

/** Every `wow_guild` with the switch on. */
export async function findMotdFollowingGuildIds(
  db: MotdReader,
): Promise<number[]> {
  const rows = await db
    .select({ guildId: guildProfiles.guildId })
    .from(guildProfiles)
    .innerJoin(guilds, eq(guilds.id, guildProfiles.guildId))
    .where(
      and(
        eq(guildProfiles.motdFollowsEvents, true),
        eq(guilds.kind, 'wow_guild'),
      ),
    );
  return rows.map((r) => r.guildId);
}

/** The event's current guild tag (null when untagged or gone). */
export async function findEventGuildId(
  db: MotdReader,
  eventId: number,
): Promise<number | null> {
  const [row] = await db
    .select({ guildId: events.guildId })
    .from(events)
    .where(eq(events.id, eventId));
  return row?.guildId ?? null;
}
