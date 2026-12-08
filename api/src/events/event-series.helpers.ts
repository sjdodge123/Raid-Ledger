/**
 * Event series helper functions for bulk edit/delete/cancel (ROK-429).
 * Implements Google Calendar-style scope operations:
 *  - 'this': single event only
 *  - 'this_and_following': from anchor event forward
 *  - 'all': every event in the recurrence group
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { eq, and, sql, inArray } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import type { UpdateEventDto, CancelEventDto } from '@raid-ledger/contract';
import type { SeriesScope } from '@raid-ledger/contract';
import type { NotificationService } from '../notifications/notification.service';
import {
  findExistingOrThrow,
  assertOwnerOrAdmin,
  notifyCancellation,
  resetSignupConfirmations,
} from './event-lifecycle.helpers';
import { buildUpdateData } from './event-update.helpers';
import { assertEventGameChangeAllowed } from './event-game-eligibility';
import {
  signalResetAborted,
  signalResetLanded,
  signalResetStarting,
  type ResetSignalEmitter,
} from './signup-confirmations-reset.signal';

type EventSelect = typeof schema.events.$inferSelect;

/** Finds all events in a recurrence group, optionally from anchor forward. */
export async function findSeriesEvents(
  db: PostgresJsDatabase<typeof schema>,
  groupId: string,
  fromStart?: Date,
): Promise<EventSelect[]> {
  const conditions = [eq(schema.events.recurrenceGroupId, groupId)];
  if (fromStart) {
    conditions.push(
      sql`lower(${schema.events.duration}) >= ${fromStart.toISOString()}::timestamptz`,
    );
  }
  const events = await db
    .select()
    .from(schema.events)
    .where(and(...conditions))
    .orderBy(sql`lower(${schema.events.duration})`);
  if (events.length === 0) {
    throw new NotFoundException('No events found in this series');
  }
  return events;
}

/** Computes millisecond delta between old start and new start. */
export function computeTimeDelta(oldStart: Date, newStartIso: string): number {
  return new Date(newStartIso).getTime() - oldStart.getTime();
}

/** Applies a millisecond delta to a duration tuple. */
export function applyTimeDelta(
  duration: [Date, Date],
  deltaMs: number,
): [Date, Date] {
  return [
    new Date(duration[0].getTime() + deltaMs),
    new Date(duration[1].getTime() + deltaMs),
  ];
}

/** Resolves the target events based on scope. */
export async function resolveTargetEvents(
  db: PostgresJsDatabase<typeof schema>,
  anchor: EventSelect,
  scope: SeriesScope,
): Promise<EventSelect[]> {
  if (scope === 'this') return [anchor];
  if (!anchor.recurrenceGroupId) {
    throw new BadRequestException('Event is not part of a series');
  }
  const fromStart =
    scope === 'this_and_following' ? anchor.duration[0] : undefined;
  return findSeriesEvents(db, anchor.recurrenceGroupId, fromStart);
}

/**
 * The series targets, after the ROK-2431 hidden/banned game-change rule.
 * `buildUpdateForTarget` writes `dto.gameId` onto EVERY target, so the game
 * counts as unchanged only when every target already has it (the web sends
 * the series' game back on a title-only edit). If one occurrence was moved to
 * another game, sending a hidden/banned game would move it onto that game,
 * so the edit is refused like any other move to such a game.
 */
async function resolveCheckedTargets(
  db: PostgresJsDatabase<typeof schema>,
  anchor: Parameters<typeof resolveTargetEvents>[1],
  scope: SeriesScope,
  dto: UpdateEventDto,
): ReturnType<typeof resolveTargetEvents> {
  const targets = await resolveTargetEvents(db, anchor, scope);
  await assertEventGameChangeAllowed(
    db,
    targets.map((e) => e.gameId),
    dto.gameId,
  );
  return targets;
}

/** Updates series events within a transaction. Returns affected IDs. */
export async function updateSeriesEvents(
  db: PostgresJsDatabase<typeof schema>,
  id: number,
  userId: number,
  isAdmin: boolean,
  scope: SeriesScope,
  dto: UpdateEventDto,
  emitter: ResetSignalEmitter,
): Promise<number[]> {
  const anchor = await findExistingOrThrow(db, id);
  assertOwnerOrAdmin(anchor, userId, isAdmin, 'update');
  const targets = await resolveCheckedTargets(db, anchor, scope, dto);
  const timeDelta = dto.startTime
    ? computeTimeDelta(anchor.duration[0], dto.startTime)
    : null;

  // ROK-2271: only a real time change resets (and signals) confirmations.
  const resetIds = timeDelta ? targets.map((e) => e.id) : [];
  await withResetSignals(emitter, resetIds, () =>
    db.transaction(async (tx) => {
      for (const evt of targets) {
        const updateData = buildUpdateForTarget(evt, anchor, dto, timeDelta);
        await tx
          .update(schema.events)
          .set(updateData)
          .where(eq(schema.events.id, evt.id));
        // ROK-1269: pass acting userId so the series editor stays confirmed.
        if (timeDelta) await resetInSeriesTx(tx, evt.id, userId, emitter);
      }
    }),
  );

  return targets.map((e) => e.id);
}

/** The reset write inside a series transaction; signalled by the caller. */
function resetInSeriesTx(
  tx: PostgresJsDatabase<typeof schema>,
  eventId: number,
  userId: number,
  emitter: ResetSignalEmitter,
): Promise<void> {
  return resetSignupConfirmations(tx, eventId, userId, emitter, {
    signalledByCaller: true,
  });
}

/**
 * ROK-2271 review round 3: the reset signals around a whole series
 * transaction — every flag up before it (no Redis call inside it), aborted
 * per event when it rolls back (rethrown), LANDED per event after commit.
 */
async function withResetSignals(
  emitter: ResetSignalEmitter,
  eventIds: readonly number[],
  write: () => Promise<void>,
): Promise<void> {
  for (const id of eventIds) await signalResetStarting(emitter, id);
  try {
    await write();
  } catch (err: unknown) {
    for (const id of eventIds) await signalResetAborted(emitter, id);
    throw err;
  }
  for (const id of eventIds) signalResetLanded(emitter, id);
}

/** Builds update data for a target event, applying time delta. */
function buildUpdateForTarget(
  target: EventSelect,
  anchor: EventSelect,
  dto: UpdateEventDto,
  timeDelta: number | null,
): Record<string, unknown> {
  const dtoForTarget = { ...dto };
  if (target.id !== anchor.id) {
    if (timeDelta) {
      const shifted = applyTimeDelta(target.duration, timeDelta);
      dtoForTarget.startTime = shifted[0].toISOString();
      dtoForTarget.endTime = shifted[1].toISOString();
    } else {
      delete dtoForTarget.startTime;
      delete dtoForTarget.endTime;
    }
  }
  return buildUpdateData(dtoForTarget, target);
}

/** Deletes series events in a single batched query. Returns affected IDs. */
export async function deleteSeriesEvents(
  db: PostgresJsDatabase<typeof schema>,
  id: number,
  userId: number,
  isAdmin: boolean,
  scope: SeriesScope,
): Promise<number[]> {
  const anchor = await findExistingOrThrow(db, id);
  assertOwnerOrAdmin(anchor, userId, isAdmin, 'delete');
  const targets = await resolveTargetEvents(db, anchor, scope);
  const targetIds = targets.map((e) => e.id);

  await db.delete(schema.events).where(inArray(schema.events.id, targetIds));

  return targetIds;
}

/** Fetches signups for multiple events in a single query, grouped by event ID. */
async function fetchSignupsByEventIds(
  db: PostgresJsDatabase<typeof schema>,
  eventIds: number[],
): Promise<Map<number, number[]>> {
  if (eventIds.length === 0) return new Map();
  const signups = await db
    .select({
      eventId: schema.eventSignups.eventId,
      userId: schema.eventSignups.userId,
    })
    .from(schema.eventSignups)
    .where(inArray(schema.eventSignups.eventId, eventIds));
  const map = new Map<number, number[]>();
  for (const s of signups) {
    if (s.userId === null) continue;
    if (!map.has(s.eventId)) map.set(s.eventId, []);
    map.get(s.eventId)!.push(s.userId);
  }
  return map;
}

/** Sends cancellation notifications for non-cancelled targets (batched). */
async function notifySeriesCancellations(
  db: PostgresJsDatabase<typeof schema>,
  notificationService: NotificationService,
  targets: EventSelect[],
  dto: CancelEventDto,
): Promise<void> {
  const toNotify = targets.filter((e) => !e.cancelledAt);
  const eventIds = toNotify.map((e) => e.id);
  const signupMap = await fetchSignupsByEventIds(db, eventIds);
  for (const evt of toNotify) {
    const userIds = signupMap.get(evt.id) ?? [];
    await notifyCancellation(notificationService, evt.id, evt, dto, userIds);
  }
}

/** Cancels series events in a single batched query. Returns affected IDs. */
export async function cancelSeriesEvents(
  db: PostgresJsDatabase<typeof schema>,
  notificationService: NotificationService,
  id: number,
  userId: number,
  isAdmin: boolean,
  scope: SeriesScope,
  dto: CancelEventDto,
): Promise<number[]> {
  const anchor = await findExistingOrThrow(db, id);
  assertOwnerOrAdmin(anchor, userId, isAdmin, 'cancel');
  const targets = await resolveTargetEvents(db, anchor, scope);
  const toCancelIds = targets.filter((e) => !e.cancelledAt).map((e) => e.id);
  const now = new Date();

  if (toCancelIds.length > 0) {
    await db
      .update(schema.events)
      .set({
        cancelledAt: now,
        cancellationReason: dto.reason ?? null,
        updatedAt: now,
      })
      .where(inArray(schema.events.id, toCancelIds));
  }

  await notifySeriesCancellations(db, notificationService, targets, dto);
  return targets.map((e) => e.id);
}
