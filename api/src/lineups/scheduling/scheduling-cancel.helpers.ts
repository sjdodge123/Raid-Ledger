/**
 * Cancel-poll voter-notification builders (ROK-1219 / F-38).
 *
 * Extracted from scheduling.service.ts (near the 300-line ESLint cap) so the
 * notification-shaping logic lives in its own focused module. Mirrors the
 * established scheduling-poll notification pattern: type `scheduling_poll` (ROK-2311)
 * with a `payload.subtype` discriminator (see
 * `notifications/scheduling-threshold.helpers.ts`).
 */
import type { Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import type { CreateNotificationInput } from '../../notifications/notification.types';
import type { NotificationService } from '../../notifications/notification.service';
import { findMatchMembers } from '../lineups-match-query.helpers';
import { resolveGameInfo } from './scheduling-event.helpers';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { emitPollCancelled } from '../lineup-lifecycle-emit.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/** Inputs needed to shape a poll-cancellation notification batch. */
export interface CancelNotificationContext {
  lineupId: number;
  matchId: number;
  gameName: string;
  /** Trimmed reason, or null when none/whitespace-only was supplied. */
  reason: string | null;
  /** Matched member user ids, with the cancelling actor already excluded. */
  recipientUserIds: number[];
}

/**
 * Build the human-readable cancellation message. Appends a `Reason: …` suffix
 * only when a reason was provided (mirrors event-lifecycle cancellation tone).
 */
export function buildCancelMessage(
  gameName: string,
  reason: string | null,
): string {
  const base = `The ${gameName} scheduling poll was cancelled.`;
  return reason ? `${base} Reason: ${reason}` : base;
}

/**
 * Build a `scheduling_poll` (ROK-2311) notification for each recipient. Returns an empty
 * array when there are no recipients (e.g. an actor-only match), so callers can
 * pass the result straight to `NotificationService.createMany`.
 */
export function buildCancelNotifications(
  ctx: CancelNotificationContext,
): CreateNotificationInput[] {
  const message = buildCancelMessage(ctx.gameName, ctx.reason);
  return ctx.recipientUserIds.map((userId) => ({
    userId,
    type: 'scheduling_poll' as const,
    title: 'Poll cancelled',
    message,
    payload: {
      subtype: 'scheduling_poll_cancelled',
      lineupId: ctx.lineupId,
      matchId: ctx.matchId,
      gameName: ctx.gameName,
      reason: ctx.reason,
    },
  }));
}

/** Normalize a raw reason: trim, treat empty/whitespace-only as no reason. */
export function normalizeReason(
  reason: string | null | undefined,
): string | null {
  const trimmed = reason?.trim();
  return trimmed ? trimmed : null;
}

/** Deps for fire-safe cancel-notification dispatch (keeps the service lean). */
export interface DispatchCancelDeps {
  db: Db;
  notifications: NotificationService;
  logger: Logger;
}

/**
 * Archive the match (source of truth), then build + dispatch poll-cancellation
 * notifications to matched voters, excluding the cancelling actor. Notification
 * dispatch is fire-safe: any failure is logged (warn), never thrown, so a
 * notification problem can't undo the archive (ROK-1219).
 *
 * The archive UPDATE is conditional on the match still being schedulable, so a
 * concurrent second cancel (two operators, or a rapid double-submit) loses the
 * transition and dispatches NO notifications — only the request that actually
 * flipped the row to `archived` notifies voters, preventing duplicate DMs.
 */
export async function archiveAndNotifyCancel(
  deps: DispatchCancelDeps,
  match: { id: number; lineupId: number; gameId: number },
  /** The cancelling user (never DM'd), or null when no user cancelled it. */
  actorUserId: number | null,
  reason: string | null,
  /** ROK-2272 S6: lifecycle bus for `POLL_CANCELLED` (winner only). */
  events?: EventEmitter2,
): Promise<void> {
  const archived = await deps.db
    .update(schema.communityLineupMatches)
    // ROK-1545 (F-02): the reason is persisted, not just DM'd — the page
    // voters land on has to be able to say WHY the poll ended.
    .set({
      status: 'archived',
      cancellationReason: reason,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.communityLineupMatches.id, match.id),
        inArray(schema.communityLineupMatches.status, [
          'scheduling',
          'suggested',
        ]),
      ),
    )
    .returning({ id: schema.communityLineupMatches.id });
  // Lost the race to a concurrent cancel — that request owns the notifications.
  if (archived.length === 0) return;
  emitPollCancelled(events, {
    matchId: match.id,
    lineupId: match.lineupId,
    reason,
  });
  try {
    const members = await findMatchMembers(deps.db, [match.id]);
    const recipientUserIds = members
      .map((m) => m.userId)
      .filter((id) => id !== actorUserId);
    if (recipientUserIds.length === 0) return;
    const { gameName } = await resolveGameInfo(deps.db, match.gameId);
    const inputs = buildCancelNotifications({
      lineupId: match.lineupId,
      matchId: match.id,
      gameName,
      reason,
      recipientUserIds,
    });
    await deps.notifications.createMany(inputs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.logger.warn(`Poll-cancel notifications failed: ${msg}`);
  }
}
