import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { emitNewGroupTag } from './event-group-tag.helpers';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import * as schema from '../drizzle/schema';
import {
  CreateEventDto,
  UpdateEventDto,
  EventResponseDto,
  InviteCharactersResultDto,
  EventListResponseDto,
  EventListQueryDto,
  DashboardResponseDto,
  RosterAvailabilityResponse,
  AggregateGameTimeResponse,
  RescheduleEventDto,
  UserEventSignupsResponseDto,
  CancelEventDto,
  UpdateEventReportLinkDto,
} from '@raid-ledger/contract';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AvailabilityService } from '../availability/availability.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationDedupService } from '../notifications/notification-dedup.service';
import { APP_EVENT_EVENTS } from '../discord-bot/discord-bot.constants';
import type { EmbedEventData } from '../discord-bot/services/discord-embed.factory';
import {
  mapEventToResponse,
  buildEmbedEventData,
  getVariantContext,
} from './event-response.helpers';
import { embedVoiceDepsFrom } from './event-response-embed.helpers';
import { queryEventList, queryUpcomingByUser } from './event-query.helpers';
import { assembleDashboard } from './event-dashboard-build.helpers';
import {
  queryRosterAvailability,
  queryAggregateGameTime,
} from './event-availability.helpers';
import {
  resetSignupConfirmations,
  deleteEvent,
  cancelEvent,
  rescheduleEvent,
} from './event-lifecycle.helpers';
import { runDelayEvent } from './event-delay.helpers';
import {
  runCreateEvent,
  emitEventLifecycle,
  hubMemberCheckFrom,
} from './event-create-flow.helpers';
import { assertEventGameChangeAllowed } from './event-game-eligibility';
import {
  findExistingEvent,
  assertCanUpdate,
  persistEventUpdate,
} from './event-update.helpers';
import { inviteMemberToEvent } from './event-invite.helpers';
import { inviteCharactersAsCaller } from './event-invite-characters.helpers';
import { setEventReportLink } from './event-report-link.helpers';
import {
  findOneEvent,
  findEventsByIds,
  assertEventExists,
} from './event-find.helpers';
import { withReschedulingPoll } from './event-rescheduling-poll.helpers';
import { ActivityLogService } from '../activity-log/activity-log.service';
import {
  auditEventCancelled,
  auditEventRescheduled,
} from './event-audit.helpers';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private db: PostgresJsDatabase<typeof schema>,
    private readonly availabilityService: AvailabilityService,
    private readonly notificationService: NotificationService,
    private readonly eventEmitter: EventEmitter2,
    private readonly activityLog: ActivityLogService,
    private readonly settingsService: SettingsService,
    private readonly notificationDedup: NotificationDedupService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Creates a single or recurring event. */
  async create(
    creatorId: number,
    dto: CreateEventDto,
  ): Promise<EventResponseDto & { allEventIds?: number[] }> {
    const deps = this.createFlowDeps();
    return runCreateEvent(deps, this.activityLog, creatorId, dto);
  }

  /** Lists events with filtering and pagination. */
  async findAll(
    query: EventListQueryDto,
    authenticatedUserId?: number,
  ): Promise<EventListResponseDto> {
    const id = authenticatedUserId;
    return queryEventList(this.db, query, id, mapEventToResponse);
  }

  /** Throws NotFoundException if the event does not exist. */
  async exists(id: number): Promise<void> {
    await assertEventExists(this.db, id);
  }

  /** Finds one event with creator, game and open reschedule poll (ROK-2465). */
  async findOne(id: number): Promise<EventResponseDto> {
    const row = await findOneEvent(this.db, id);
    return withReschedulingPoll(this.db, mapEventToResponse(row));
  }

  /** Finds multiple events by IDs. */
  async findByIds(ids: number[]): Promise<EventResponseDto[]> {
    const rows = await findEventsByIds(this.db, ids);
    return rows.map((row) => mapEventToResponse(row));
  }

  /** Returns the dashboard view for the authenticated user. */
  async getMyDashboard(
    userId: number,
    isAdmin: boolean,
  ): Promise<DashboardResponseDto> {
    return assembleDashboard(this.db, userId, isAdmin);
  }

  /** Fetches upcoming events a user is signed up for. */
  async findUpcomingByUser(
    userId: number,
    limit = 6,
  ): Promise<UserEventSignupsResponseDto> {
    return queryUpcomingByUser(this.db, userId, limit, mapEventToResponse);
  }

  /** Updates an event's fields after ownership verification. */
  async update(
    id: number,
    userId: number,
    isAdmin: boolean,
    dto: UpdateEventDto,
  ): Promise<EventResponseDto> {
    const existing = await findExistingEvent(this.db, id);
    assertCanUpdate(existing, userId, isAdmin);
    await assertEventGameChangeAllowed(this.db, [existing.gameId], dto.gameId);
    await persistEventUpdate(this.db, existing, dto);
    const res = await this.postMutate(
      id,
      userId,
      'updated',
      APP_EVENT_EVENTS.UPDATED,
    );
    // ROK-1832 D6b: a newly set group gets its late-tag fan-out.
    emitNewGroupTag(this.eventEmitter, id, dto.guildId, existing.guildId);
    return res;
  }

  /**
   * ROK-1725: sets or clears the report link. Deliberately skips postMutate —
   * no UPDATED emit, so no embed redraw / Scheduled Event / calendar sync.
   */
  async updateReportLink(
    id: number,
    userId: number,
    isAdmin: boolean,
    dto: UpdateEventReportLinkDto,
  ): Promise<EventResponseDto> {
    await setEventReportLink(this.db, id, userId, isAdmin, dto);
    this.logger.log(`Event report link set: ${id} by user ${userId}`);
    return this.findOne(id);
  }

  /** Deletes an event after ownership verification. */
  async delete(id: number, userId: number, isAdmin: boolean): Promise<void> {
    await deleteEvent(this.db, this.eventEmitter, id, userId, isAdmin);
    this.logger.log(`Event deleted: ${id} by user ${userId}`);
  }

  /** Cancels an event and notifies signed-up users. */
  async cancel(
    eventId: number,
    userId: number,
    isAdmin: boolean,
    dto: CancelEventDto,
  ): Promise<EventResponseDto> {
    await cancelEvent(
      this.db,
      this.notificationService,
      eventId,
      userId,
      isAdmin,
      dto,
    );
    const reason = dto.reason ?? null;
    await auditEventCancelled(this.activityLog, eventId, userId, reason);
    return this.postMutate(
      eventId,
      userId,
      'cancelled',
      APP_EVENT_EVENTS.CANCELLED,
    );
  }

  /** Returns roster availability for an event's signed-up users. */
  async getRosterAvailability(
    eventId: number,
    from?: string,
    to?: string,
  ): Promise<RosterAvailabilityResponse> {
    const event = await this.findOne(eventId);
    const avail = this.availabilityService;
    return queryRosterAvailability(this.db, avail, event, eventId, from, to);
  }

  /** Returns aggregate game-time heatmap for an event's roster. */
  async getAggregateGameTime(
    eventId: number,
  ): Promise<AggregateGameTimeResponse> {
    await this.exists(eventId);
    return queryAggregateGameTime(this.db, eventId);
  }

  /**
   * ROK-2271: reset every active signup's confirmation (the rescheduler
   * excepted), signalling the event thread around the write.
   */
  async resetConfirmations(eventId: number, by: number | null): Promise<void> {
    const { db, eventEmitter } = this;
    await resetSignupConfirmations(db, eventId, by, eventEmitter);
  }

  /** Reschedules an event and notifies participants. */
  async reschedule(
    eventId: number,
    userId: number,
    isAdmin: boolean,
    dto: RescheduleEventDto,
  ): Promise<EventResponseDto> {
    const eventBefore = await this.findOne(eventId);
    const { db, notificationService: ns, eventEmitter: em } = this;
    await rescheduleEvent(db, ns, eventId, userId, isAdmin, dto, em);
    const { startTime: oldStart } = eventBefore;
    const change = { eventId, userId, oldStart, newStart: dto.startTime };
    await auditEventRescheduled(this.activityLog, change);
    return this.postMutate(
      eventId,
      userId,
      'rescheduled',
      APP_EVENT_EVENTS.UPDATED,
    );
  }

  /**
   * Delays an event by `minutes` (host-only, ROK-1379).
   *
   * Lightweight vs reschedule: shifts the duration, sends an `event_delayed`
   * notice (no confirm/decline), updates the Discord scheduled event + channel
   * embed, and does NOT reset signup confirmations.
   */
  async delayEvent(
    eventId: number,
    minutes: number,
    actorUserId: number,
    isAdmin = false,
  ): Promise<EventResponseDto> {
    const defaultTimezone =
      (await this.settingsService.getDefaultTimezone()) ?? 'UTC';
    return runDelayEvent(
      this.db,
      this.notificationService,
      this.postMutate.bind(this),
      eventId,
      minutes,
      actorUserId,
      isAdmin,
      defaultTimezone,
    );
  }

  /**
   * Invites a registered member to an event via Discord ID. ROK-2395: only the
   * event's creator or an operator/admin (403 otherwise).
   */
  async inviteMember(
    eventId: number,
    inviterId: number,
    isAdmin: boolean,
    discordId: string,
  ): Promise<{ message: string; alreadyInvited: boolean }> {
    const event = await this.findOne(eventId);
    return inviteMemberToEvent(
      {
        db: this.db,
        notificationService: this.notificationService,
        eventEmitter: this.eventEmitter,
        logger: this.logger,
      },
      event,
      eventId,
      { id: inviterId, isAdmin },
      discordId,
    );
  }

  /**
   * ROK-2215: invites the owners of planned characters. Event creator or
   * operator/admin only (403 otherwise); skips are reported, never thrown.
   */
  async inviteCharacters(
    eventId: number,
    caller: { id: number; isAdmin: boolean },
    characterIds: string[],
  ): Promise<InviteCharactersResultDto> {
    const deps = this.createFlowDeps();
    return inviteCharactersAsCaller(deps, eventId, caller, characterIds);
  }

  /** Embed data incl. the shared voice line (planned temp channel or link). */
  async buildEmbedEventData(eventId: number): Promise<EmbedEventData> {
    const event = await this.findOne(eventId);
    const voice = embedVoiceDepsFrom(this.moduleRef, this.settingsService);
    return buildEmbedEventData(this.db, event, eventId, voice);
  }

  /**
   * Re-fetch an event and emit a Discord lifecycle event (ROK-1370).
   * Lets non-events callers (e.g. the reschedule-poll flow) drive the same
   * embed/scheduled-event listeners without reaching into the event emitter.
   */
  async emitLifecycleEvent(eventId: number, emitKey: string): Promise<void> {
    emitEventLifecycle(this.eventEmitter, emitKey, await this.findOne(eventId));
  }

  /** Gets the dominant game variant and region for an event. */
  async getVariantContext(
    eventId: number,
  ): Promise<{ gameVariant: string | null; region: string | null }> {
    return getVariantContext(this.db, eventId);
  }

  /** Logs, re-fetches, and emits a lifecycle event after a mutation. */
  private async postMutate(
    eventId: number,
    userId: number,
    action: string,
    emitKey: string,
  ): Promise<EventResponseDto> {
    this.logger.log(`Event ${action}: ${eventId} by user ${userId}`);
    const event = await this.findOne(eventId);
    emitEventLifecycle(this.eventEmitter, emitKey, event);
    return event;
  }

  private createFlowDeps() {
    return {
      db: this.db,
      eventEmitter: this.eventEmitter,
      logger: this.logger,
      findByIds: (ids: number[]) => this.findByIds(ids),
      findOne: (id: number) => this.findOne(id),
      // ROK-1371: post-create follow-up fan-out (NotificationService already injected).
      notificationService: this.notificationService,
      noticeDedup: this.notificationDedup,
      isHubMember: hubMemberCheckFrom(this.moduleRef),
    };
  }
}
