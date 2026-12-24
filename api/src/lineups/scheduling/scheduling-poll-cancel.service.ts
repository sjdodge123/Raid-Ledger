/**
 * Closing an open scheduling poll — the one path behind both doors:
 *
 * - an operator cancels the poll (`POST …/schedule/:matchId/cancel`), and
 * - the event a reschedule poll is linked to is cancelled (the
 *   `event.cancelled` listener), which used to leave the poll open and
 *   votable on a dead event.
 *
 * Either way the match is archived and its voters are told (ROK-1219), a
 * reschedule poll's carrier lineup is archived and its event released at once
 * (see `scheduling-cancel-release.helpers.ts`), and the poll card re-renders.
 */
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { APP_EVENT_EVENTS } from '../../discord-bot/discord-bot.constants';
import { EmbedSyncQueueService } from '../../discord-bot/queues/embed-sync.queue';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { EventsService } from '../../events/events.service';
import { NotificationService } from '../../notifications/notification.service';
import { emitStandaloneLineupArchived } from '../lineup-lifecycle-emit.helpers';
import { healClearedEventEmbeds } from '../lineups-embed-heal.helpers';
import { findMatchById } from '../lineups-match-query.helpers';
import {
  archiveAndNotifyCancel,
  normalizeReason,
} from './scheduling-cancel.helpers';
import {
  findOpenPollsForEvent,
  releaseCancelledReschedulePoll,
  type ClosablePoll,
  type PollRelease,
} from './scheduling-cancel-release.helpers';
import {
  assertSchedulable,
  assertSchedulingEnabled,
} from './scheduling-guard.helpers';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';

/** The reason voters see when their poll closed because its event did. */
export const EVENT_CANCELLED_POLL_REASON = 'The event was cancelled';

const describeError = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

@Injectable()
export class SchedulingPollCancelService {
  private readonly logger = new Logger(SchedulingPollCancelService.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly notifications: NotificationService,
    private readonly pollEmbed: SchedulingPollEmbedService,
    private readonly eventsService: EventsService,
    private readonly embedSyncQueue: EmbedSyncQueueService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * Cancel/archive a scheduling poll (operator). Archives first (source of
   * truth), then notifies matched voters except the actor. Notification
   * dispatch is fire-safe — a failure is logged, never thrown (ROK-1219).
   */
  async cancelPoll(
    matchId: number,
    actorUserId: number,
    reason?: string | null,
  ): Promise<void> {
    const [match] = await findMatchById(this.db, matchId);
    if (!match) throw new NotFoundException('Match not found');
    assertSchedulingEnabled(match);
    assertSchedulable(match);
    await this.close(match, actorUserId, normalizeReason(reason));
  }

  /**
   * Close every poll still open on an event that was just cancelled. Never
   * throws: a failure is logged per poll and must not reach the event cancel.
   */
  async closePollsForCancelledEvent(eventId: number): Promise<void> {
    try {
      const polls = await findOpenPollsForEvent(this.db, eventId);
      for (const poll of polls) await this.closeOrLog(poll, eventId);
    } catch (err) {
      this.logger.warn(
        `Failed to find open polls for cancelled event ${eventId}: ${describeError(err)}`,
      );
    }
  }

  private async closeOrLog(poll: ClosablePoll, eventId: number): Promise<void> {
    try {
      // No actor: the event's canceller is not on the payload, so every
      // voter hears that their poll ended.
      await this.close(poll, null, EVENT_CANCELLED_POLL_REASON);
    } catch (err) {
      this.logger.warn(
        `Failed to close poll ${poll.id} for cancelled event ${eventId}: ${describeError(err)}`,
      );
    }
  }

  /** Archive + notify, release a reschedule poll's event, re-render the card. */
  private async close(
    match: ClosablePoll,
    actorUserId: number | null,
    reason: string | null,
  ): Promise<void> {
    await archiveAndNotifyCancel(
      { db: this.db, notifications: this.notifications, logger: this.logger },
      match,
      actorUserId,
      reason,
      this.events,
    );
    await this.releaseLinkedEvent(match);
    // ROK-1461: archived — re-render so the embed shows "POLL CLOSED".
    this.pollEmbed.fireUpdateEmbed(match.id);
  }

  /**
   * Archive the carrier lineup and release the event. Logged, not thrown: the
   * match is already archived, so a retry could only 400 — and the carrier's
   * own archive job still releases the event at its deadline.
   */
  private async releaseLinkedEvent(match: ClosablePoll): Promise<void> {
    let out: PollRelease;
    try {
      out = await releaseCancelledReschedulePoll(this.db, match);
    } catch (err) {
      this.logger.error(
        `Poll ${match.id} cancelled, but releasing event ${match.linkedEventId} failed — it stays marked rescheduling until lineup ${match.lineupId} archives: ${describeError(err)}`,
      );
      return;
    }
    if (out.archivedLineupId !== null) {
      emitStandaloneLineupArchived(this.events, out.archivedLineupId);
    }
    if (out.releasedEventId !== null && !out.eventCancelled) {
      this.healReleasedEvent(out.releasedEventId);
    }
  }

  /**
   * The event is back at its original time: restore what opening the poll
   * took away. Same two steps as the expiry path (embed re-sync +
   * `RESCHEDULE_CLEARED` for calendar copies and the forum post lock) plus
   * the lock-in's `UPDATED` re-emit, which recreates the Discord Scheduled
   * Event now instead of at the next reconciliation. Never for a cancelled
   * event — the re-emit would recreate a Scheduled Event for a dead event.
   */
  private healReleasedEvent(eventId: number): void {
    const warn = (err: unknown) =>
      this.logger.warn(
        `Event ${eventId} released, but restoring its Discord card failed: ${describeError(err)}`,
      );
    try {
      const heal = healClearedEventEmbeds(
        this.embedSyncQueue,
        this.logger,
        this.events,
      );
      heal([eventId]);
    } catch (err) {
      warn(err);
    }
    this.eventsService
      .emitLifecycleEvent(eventId, APP_EVENT_EVENTS.UPDATED)
      .catch(warn);
  }
}
