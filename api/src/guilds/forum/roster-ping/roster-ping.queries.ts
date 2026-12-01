/**
 * ROK-2390 — roster ping reads: the event, whether the author may ping
 * (a `signed_up` / `tentative` signup — ruling OQ-1: signed-up only,
 * organisers not exempt),
 * and the roster to ping.
 */
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import { WRITABLE_SIGNUP_STATUSES } from '../event-discussion/event-discussion.queries';
import type { Db } from '../hub-forum.queries';
import type { RosterPingRow } from './roster-ping.recipients';

/** What the ping needs from `events`. `end` = the effective end. */
export interface RosterPingEvent {
  title: string;
  end: Date;
  cancelledAt: Date | null;
}

/** The later of the scheduled end and a Quick Play extension. */
export function effectiveEnd(
  scheduledEnd: Date,
  extendedUntil: Date | null,
): Date {
  if (extendedUntil !== null && extendedUntil > scheduledEnd)
    return extendedUntil;
  return scheduledEnd;
}

/** The event, or null when it was deleted. */
export async function findRosterPingEvent(
  db: Db,
  eventId: number,
): Promise<RosterPingEvent | null> {
  const e = schema.events;
  const [row] = await db
    .select({
      title: e.title,
      duration: e.duration,
      extendedUntil: e.extendedUntil,
      cancelledAt: e.cancelledAt,
    })
    .from(e)
    .where(eq(e.id, eventId))
    .limit(1);
  if (!row) return null;
  const end = effectiveEnd(row.duration[1], row.extendedUntil);
  return { title: row.title, end, cancelledAt: row.cancelledAt };
}

/** True when `userId` holds a `signed_up` / `tentative` signup. */
export async function isRosterSignupByUser(
  db: Db,
  eventId: number,
  userId: number,
): Promise<boolean> {
  const s = schema.eventSignups;
  const [row] = await db
    .select({ id: s.id })
    .from(s)
    .where(
      and(
        eq(s.eventId, eventId),
        eq(s.userId, userId),
        inArray(s.status, [...WRITABLE_SIGNUP_STATUSES]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * True when the Discord user holds a `signed_up` / `tentative` signup —
 * through a linked account (`users.discord_id`) or anonymously
 * (`event_signups.discord_user_id`), as the R11 thread-write rule reads it.
 */
export async function isRosterSignupByDiscord(
  db: Db,
  eventId: number,
  discordId: string,
): Promise<boolean> {
  const s = schema.eventSignups;
  const u = schema.users;
  const [row] = await db
    .select({ id: s.id })
    .from(s)
    .leftJoin(u, eq(u.id, s.userId))
    .where(
      and(
        eq(s.eventId, eventId),
        inArray(s.status, [...WRITABLE_SIGNUP_STATUSES]),
        or(eq(u.discordId, discordId), eq(s.discordUserId, discordId)),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The event's `signed_up` (bench included) + `tentative` roster; deactivated users dropped. */
export async function listRosterPingRecipients(
  db: Db,
  eventId: number,
): Promise<RosterPingRow[]> {
  const s = schema.eventSignups;
  const u = schema.users;
  const rows = await db
    .select({
      status: s.status,
      userId: s.userId,
      userDiscordId: u.discordId,
      discordUserId: s.discordUserId,
    })
    .from(s)
    .leftJoin(u, eq(u.id, s.userId))
    .where(
      and(
        eq(s.eventId, eventId),
        inArray(s.status, [...WRITABLE_SIGNUP_STATUSES]),
        isNull(u.deactivatedAt),
      ),
    );
  return rows.map((r) => ({
    status: r.status,
    userId: r.userId,
    discordId: r.userDiscordId ?? r.discordUserId,
  }));
}
