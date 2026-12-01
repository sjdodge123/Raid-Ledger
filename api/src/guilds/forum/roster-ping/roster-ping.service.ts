/**
 * ROK-2390 — `@event` in an event discussion pings everyone signed up.
 *
 * One service decides for every surface (web reply, hub Discord post,
 * planning Discord post): token → event open → author signed up → roster →
 * cooldown claim → bell rows → `ROSTER_PING_SENT` for the Discord mention.
 * It never imports the Discord module; the Discord listener subscribes.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  EventDiscussionReplyCreated,
  HubForumReply,
  RosterPingOutcome,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { NotificationService } from '../../../notifications/notification.service';
import type { CreateNotificationInput } from '../../../notifications/notification.types';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import type { Db } from '../hub-forum.queries';
import {
  claimRosterPing,
  type CooldownRedis,
  type RosterPingClaim,
} from './roster-ping.cooldown';
import {
  bellMessage,
  bellTitle,
  eventDiscussionPath,
} from './roster-ping.copy';
import { hasEventPing, pingExcerpt } from './roster-ping.detect';
import { ROSTER_PING_SENT, type RosterPingSent } from './roster-ping.events';
import {
  findRosterPingEvent,
  isRosterSignupByDiscord,
  isRosterSignupByUser,
  listRosterPingRecipients,
  type RosterPingEvent,
} from './roster-ping.queries';
import {
  pingAfterReply,
  withRosterPing,
  type PingThreadColumns,
} from './roster-ping.reply';
import {
  rosterPingTargets,
  type RosterPingAuthor,
} from './roster-ping.recipients';

/** One `@event` candidate from any surface. */
export interface RosterPingRequest {
  eventId: number;
  /** The reply body (markdown / Discord content). */
  body: string;
  author: RosterPingAuthor;
}

/** The bell outlives the event by a day. */
const BELL_GRACE_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class EventRosterPingService {
  private readonly logger = new Logger(EventRosterPingService.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    @Inject(REDIS_CLIENT) private readonly redis: CooldownRedis,
    private readonly notifications: NotificationService,
    private readonly emitter: EventEmitter2,
  ) {}

  /**
   * Ping the roster when `body` holds `@event`. Returns null when there is
   * no token, the event is gone / cancelled / ended, or Redis failed (fail
   * closed); otherwise the outcome the surface reports.
   */
  async request(
    input: RosterPingRequest,
    now: Date = new Date(),
  ): Promise<RosterPingOutcome | null> {
    if (!hasEventPing(input.body)) return null;
    const event = await findRosterPingEvent(this.db, input.eventId);
    if (event === null || !isOpen(event, now)) return null;
    if (!(await this.authorEligible(input))) return { status: 'not_signed_up' };
    const rows = await listRosterPingRecipients(this.db, input.eventId);
    const targets = rosterPingTargets(rows, input.author);
    if (targets.count === 0) return { status: 'nobody' };
    const claim = await this.claim(input.eventId, now);
    if (claim === null) return null;
    if (!claim.claimed) {
      return { status: 'cooldown', retryInSec: claim.retryInSec };
    }
    await this.notify(input, event, targets.userIds);
    this.emitSent(input, targets.discordIds);
    return { status: 'sent', pinged: targets.count };
  }

  /**
   * The one ping after a web reply (event panel + hub Forum tab both land in
   * `HubForumService.createReply`): the reply plus `rosterPing` when the
   * attached event thread's body held `@event`. Never throws.
   */
  async afterReply(
    thread: PingThreadColumns,
    actorId: number,
    reply: HubForumReply,
  ): Promise<EventDiscussionReplyCreated> {
    const posted = { thread, actorId, reply, now: new Date() };
    const outcome = await pingAfterReply(this, this.logger, posted);
    return withRosterPing(reply, outcome);
  }

  /** Ruling OQ-1: a `signed_up` / `tentative` signup on every surface. */
  private async authorEligible(input: RosterPingRequest): Promise<boolean> {
    const { userId, discordId } = input.author;
    if (
      userId !== null &&
      (await isRosterSignupByUser(this.db, input.eventId, userId))
    ) {
      return true;
    }
    if (discordId === null) return false;
    return isRosterSignupByDiscord(this.db, input.eventId, discordId);
  }

  /** The cooldown claim, or null when Redis failed (fail closed, §4.5). */
  private async claim(
    eventId: number,
    now: Date,
  ): Promise<RosterPingClaim | null> {
    try {
      return await claimRosterPing(this.redis, eventId, now);
    } catch (err) {
      this.logger.warn(
        `roster ping cooldown claim failed for event ${eventId}: ${String(err)}`,
      );
      return null;
    }
  }

  /** One bell row per Raid Ledger recipient; never a Discord DM. */
  private async notify(
    input: RosterPingRequest,
    event: RosterPingEvent,
    userIds: readonly number[],
  ): Promise<void> {
    if (userIds.length === 0) return;
    const title = bellTitle(input.author.name);
    const message = bellMessage(event.title, pingExcerpt(input.body));
    const payload = {
      link: eventDiscussionPath(input.eventId),
      rosterPingEventId: input.eventId,
    };
    const expiresAt = new Date(event.end.getTime() + BELL_GRACE_MS);
    await this.notifications.createManyIsolated(
      userIds.map((userId): CreateNotificationInput => ({
        userId,
        type: 'event_roster_ping',
        title,
        message,
        payload,
        expiresAt,
        skipDiscord: true,
      })),
    );
  }

  /** Hand the Discord mention to the listener (only when someone has a real id). */
  private emitSent(input: RosterPingRequest, discordIds: string[]): void {
    if (discordIds.length === 0) return;
    const payload: RosterPingSent = {
      eventId: input.eventId,
      authorName: input.author.name,
      discordIds,
    };
    this.emitter.emit(ROSTER_PING_SENT, payload);
  }
}

/** Not cancelled and not yet over — the thread is read-only otherwise. */
function isOpen(event: RosterPingEvent, now: Date): boolean {
  return event.cancelledAt === null && event.end.getTime() > now.getTime();
}
