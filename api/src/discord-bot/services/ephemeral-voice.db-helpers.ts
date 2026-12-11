import { eq, and, isNull, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import { rosterJoinOnSignupInEvent } from '../../events/roster-assignment-scope.helpers';
import { utcIsoText, utcWallClock } from '../../drizzle/timestamp-utils';
import type { RosterSignupRow } from './ephemeral-voice.private.helpers';
import type { EphemeralVoiceState } from './planned-ephemeral-voice.helpers';

/**
 * Fetch an event's live ephemeral voice channel id (null when none). Shared by
 * the voice-link resolution paths that only have an eventId (embed-poster,
 * event-listener embed update) so they resolve Tier-0 consistently. ROK-1352.
 */
export async function getEphemeralChannelId(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ ephemeralVoiceChannelId: schema.events.ephemeralVoiceChannelId })
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  return row?.ephemeralVoiceChannelId ?? null;
}

/**
 * An event's ephemeral-voice columns for the embed-poster path, which only has
 * an eventId: the live channel (Tier 0) plus what the planned-channel decision
 * needs (operator ruling 2026-11-13). A missing row reads as "nothing planned".
 */
export async function getEphemeralVoiceState(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<EphemeralVoiceState> {
  const [row] = await db
    .select({
      ephemeralVoiceChannelId: schema.events.ephemeralVoiceChannelId,
      ephemeralVoiceEnabled: schema.events.ephemeralVoiceEnabled,
      cancelledAt: schema.events.cancelledAt,
      reschedulingPollId: schema.events.reschedulingPollId,
    })
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  return {
    channelId: row?.ephemeralVoiceChannelId ?? null,
    enabled: row?.ephemeralVoiceEnabled ?? null,
    cancelled: (row?.cancelledAt ?? null) !== null,
    rescheduling: (row?.reschedulingPollId ?? null) !== null,
  };
}

/** Event fields the ephemeral-voice lifecycle needs (ROK-1352). */
export interface EphemeralEventRow {
  id: number;
  title: string;
  gameId: number | null;
  startTime: string;
  endTime: string;
  recurrenceGroupId: string | null;
  ephemeralVoiceEnabled: boolean | null;
  ephemeralVoiceChannelId: string | null;
  /** ROK-1386: roster-only lock on the ephemeral channel (null = open). */
  privateVoice: boolean | null;
}

/**
 * Effective end: an extension (ROK-490) wins over the scheduled upper bound.
 * `duration` and `extended_until` are zone-less UTC, so reads go through
 * `utcIsoText` and compares through `utcWallClock` (see timestamp-utils).
 */
const effectiveEnd = (): SQL =>
  sql`COALESCE(${schema.events.extendedUntil}, upper(${schema.events.duration}))`;

const EVENT_FIELDS = {
  id: schema.events.id,
  title: schema.events.title,
  gameId: schema.events.gameId,
  startTime: utcIsoText(sql`lower(${schema.events.duration})`),
  endTime: utcIsoText(effectiveEnd()),
  recurrenceGroupId: schema.events.recurrenceGroupId,
  ephemeralVoiceEnabled: schema.events.ephemeralVoiceEnabled,
  ephemeralVoiceChannelId: schema.events.ephemeralVoiceChannelId,
  privateVoice: schema.events.privateVoice,
};

/**
 * Events whose start falls within `[now, now + bufferMs]`, are not cancelled,
 * and have no ephemeral channel yet. Gate resolution (global/series/override)
 * is applied per-candidate by the service. Window scan is naturally
 * idempotent + reschedule-safe (mirrors the SE start-scan).
 */
export async function findCreateCandidates(
  db: PostgresJsDatabase<typeof schema>,
  now: Date,
  bufferMs: number,
): Promise<EphemeralEventRow[]> {
  const until = new Date(now.getTime() + bufferMs);
  return db
    .select(EVENT_FIELDS)
    .from(schema.events)
    .where(
      and(
        isNull(schema.events.cancelledAt),
        // ROK-1370: don't spin up a temp voice channel for an old start time
        // that an open reschedule poll is voting away.
        isNull(schema.events.reschedulingPollId),
        isNull(schema.events.ephemeralVoiceChannelId),
        sql`lower(${schema.events.duration}) >= ${utcWallClock(now)}`,
        sql`lower(${schema.events.duration}) <= ${utcWallClock(until)}`,
      ),
    );
}

/**
 * Events that have a live ephemeral channel whose effective end is more than
 * `idleMs` in the past — the reaper's delete candidates (occupancy re-checked
 * against Discord by the caller before delete).
 */
export async function findReapCandidates(
  db: PostgresJsDatabase<typeof schema>,
  now: Date,
  idleMs: number,
): Promise<EphemeralEventRow[]> {
  const cutoff = new Date(now.getTime() - idleMs);
  return db
    .select(EVENT_FIELDS)
    .from(schema.events)
    .where(
      and(
        isNotNull(schema.events.ephemeralVoiceChannelId),
        sql`${effectiveEnd()} <= ${utcWallClock(cutoff)}`,
      ),
    );
}

/** An in-flight ephemeral event plus its SE id, for the name-reconcile scan. */
export interface NameReconcileRow extends EphemeralEventRow {
  discordScheduledEventId: string | null;
}

/**
 * In-flight ephemeral events for the name-reconcile / deploy backfill scan:
 * those that hold a live ephemeral channel, are not cancelled, and have not yet
 * ended (effective end >= now). Includes `discordScheduledEventId` so the SE name
 * can be reconciled alongside the channel name. Ended channels are left to the
 * reaper. Returns a naturally small set (only events near/in their window).
 */
export async function findNameReconcileCandidates(
  db: PostgresJsDatabase<typeof schema>,
  now: Date,
): Promise<NameReconcileRow[]> {
  return db
    .select({
      ...EVENT_FIELDS,
      discordScheduledEventId: schema.events.discordScheduledEventId,
    })
    .from(schema.events)
    .where(
      and(
        isNotNull(schema.events.ephemeralVoiceChannelId),
        isNull(schema.events.cancelledAt),
        sql`${effectiveEnd()} >= ${utcWallClock(now)}`,
      ),
    );
}

/** Fetch a single event's ephemeral-relevant fields. */
export async function fetchEventForEphemeral(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<EphemeralEventRow | null> {
  const [row] = await db
    .select(EVENT_FIELDS)
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  return row ?? null;
}

/** Persist the live ephemeral channel id (set BEFORE SE create/repoint). */
export async function setEphemeralChannelId(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
  channelId: string,
): Promise<void> {
  await db
    .update(schema.events)
    .set({ ephemeralVoiceChannelId: channelId })
    .where(eq(schema.events.id, eventId));
}

/** Clear the ephemeral channel id (after the channel is destroyed). */
export async function clearEphemeralChannelId(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<void> {
  await db
    .update(schema.events)
    .set({ ephemeralVoiceChannelId: null })
    .where(eq(schema.events.id, eventId));
}

/**
 * ROK-1352: atomically claim the ephemeral slot — set the channel id only if it
 * is still null. Returns false when an overlapping scan (slow cron tick + next
 * tick, manual scan, or a second instance) already claimed it; the caller should
 * then delete the channel it just created. Guards against duplicate/orphan
 * channels (Codex review).
 */
export async function claimEphemeralChannelId(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
  channelId: string,
): Promise<boolean> {
  const claimed = await db
    .update(schema.events)
    .set({ ephemeralVoiceChannelId: channelId })
    .where(
      and(
        eq(schema.events.id, eventId),
        isNull(schema.events.ephemeralVoiceChannelId),
      ),
    )
    .returning({ id: schema.events.id });
  return claimed.length > 0;
}

/** Minimal ScheduledEventData for re-pointing an SE after channel create/destroy. */
export interface RepointEventData {
  title: string;
  startTime: string;
  endTime: string;
  signupCount: number;
  game: { name: string } | null;
}

/** Build the SE re-point payload (game name + signup count) for an event. */
export async function buildRepointData(
  db: PostgresJsDatabase<typeof schema>,
  ev: EphemeralEventRow,
): Promise<RepointEventData> {
  // The game-name lookup and the signup count are independent — run concurrently
  // (this runs per candidate in the scheduler/reaper scan loops). ROK-1352.
  const [gameRows, countRows] = await Promise.all([
    ev.gameId !== null
      ? db
          .select({ name: schema.games.name })
          .from(schema.games)
          .where(eq(schema.games.id, ev.gameId))
          .limit(1)
      : Promise.resolve([] as { name: string }[]),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.eventSignups)
      .where(eq(schema.eventSignups.eventId, ev.id)),
  ]);
  const game = gameRows[0] ? { name: gameRows[0].name } : null;
  return {
    title: ev.title,
    startTime: ev.startTime,
    endTime: ev.endTime,
    signupCount: countRows[0]?.count ?? 0,
    game,
  };
}

/** Find the event row that currently owns a given ephemeral channel id. */
export async function findEventByEphemeralChannel(
  db: PostgresJsDatabase<typeof schema>,
  channelId: string,
): Promise<EphemeralEventRow | null> {
  const [row] = await db
    .select(EVENT_FIELDS)
    .from(schema.events)
    .where(eq(schema.events.ephemeralVoiceChannelId, channelId))
    .limit(1);
  return row ?? null;
}

/**
 * ROK-1386: fetch every signup for an event reduced to the fields the private
 * allow-list cares about — roster slot (LEFT JOIN roster_assignments.role, null
 * when unallocated), attendance status, the linked member's Discord id, and the
 * anonymous-participant fallback id. Fed straight into `computeAllowedDiscordIds`.
 */
export async function fetchRosterSignupRows(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<RosterSignupRow[]> {
  return db
    .select({
      assignedSlot: schema.rosterAssignments.role,
      status: schema.eventSignups.status,
      userDiscordId: schema.users.discordId,
      signupDiscordUserId: schema.eventSignups.discordUserId,
    })
    .from(schema.eventSignups)
    .leftJoin(schema.rosterAssignments, rosterJoinOnSignupInEvent())
    .leftJoin(schema.users, eq(schema.users.id, schema.eventSignups.userId))
    .where(eq(schema.eventSignups.eventId, eventId));
}
