import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, and } from 'drizzle-orm';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import * as schema from '../drizzle/schema';
import { announcementRowsOnly } from '../discord-bot/services/event-message-rows.helpers';
import { NotificationService } from './notification.service';
import type { EventVoicePayload } from './notification-voice.helpers';
import { NotificationDedupService } from './notification-dedup.service';
import { SettingsService } from '../settings/settings.service';
import { DiscordBotClientService } from '../discord-bot/discord-bot-client.service';
import { ChannelResolverService } from '../discord-bot/services/channel-resolver.service';
import { CronJobService } from '../cron-jobs/cron-job.service';
import {
  type EligibleEvent,
  findEligibleEvents,
  findRecipients,
  findAbsentUsers,
  buildSignupSummary,
  buildDiscordUrl,
  isWithinGracePeriod,
  resolveBumpChannel,
  formatBumpLog,
  buildBumpEmbed,
} from './recruitment-reminder.helpers';
import {
  DISCORD_MESSAGE_KEY,
  buildLiteralDmMessage,
} from './notification-embed.discord-text';

/** TTL for recruitment-reminder dedup keys: 48 hours in seconds */
const DEDUP_TTL_SECONDS = 48 * 60 * 60;

/**
 * Sends recruitment reminder DMs and bumps the embed ~24 hours before
 * an event that still has open spots (ROK-535).
 */
@Injectable()
export class RecruitmentReminderService {
  private readonly logger = new Logger(RecruitmentReminderService.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private db: PostgresJsDatabase<typeof schema>,
    private readonly notificationService: NotificationService,
    private readonly dedupService: NotificationDedupService,
    private readonly settingsService: SettingsService,
    private readonly discordBotClient: DiscordBotClientService,
    private readonly cronJobService: CronJobService,
    private readonly channelResolver: ChannelResolverService,
  ) {}

  @Cron('45 */15 * * * *', {
    name: 'RecruitmentReminderService_checkAndSendReminders',
  })
  async handleCron(): Promise<void> {
    await this.cronJobService.executeWithTracking(
      'RecruitmentReminderService_checkAndSendReminders',
      () => this.checkAndSendReminders(),
    );
  }

  /** Check and send recruitment reminders for eligible events. */
  async checkAndSendReminders(): Promise<void | false> {
    const events = await findEligibleEvents(this.db);
    if (events.length === 0) return false;

    const now = Date.now();
    const eligible: EligibleEvent[] = [];
    const graceSkippedIds: number[] = [];
    for (const e of events) {
      if (isWithinGracePeriod(e, now)) {
        graceSkippedIds.push(e.id);
      } else {
        eligible.push(e);
      }
    }
    if (graceSkippedIds.length > 0) {
      this.logger.debug(
        `Skipped ${graceSkippedIds.length} events in grace period: ${graceSkippedIds.join(', ')}`,
      );
    }
    if (eligible.length === 0) return false;

    this.logger.log(
      `Found ${eligible.length} eligible events for recruitment reminders`,
    );
    for (const event of eligible) {
      await this.processEvent(event);
    }
  }

  /**
   * DEMO fixture seam (ROK-1812): post the channel bump for ONE eligible
   * event now, skipping the grace period and dedup so a smoke test can get a
   * live bump without backdating `created_at`. `not-eligible` when the event
   * has no embed, is full, is outside the 48h window or has no game;
   * `not-posted` when it was eligible but the post was skipped or failed
   * (bot offline, channel unresolved, Discord error — see the warn log).
   * Calling it twice posts a second bump and orphans the first card.
   */
  async postBumpNowForEvent(
    eventId: number,
  ): Promise<'posted' | 'not-eligible' | 'not-posted'> {
    const events = await findEligibleEvents(this.db);
    const event = events.find((e) => e.id === eventId);
    if (!event) return 'not-eligible';
    return (await this.postChannelBump(event)) ? 'posted' : 'not-posted';
  }

  /** Process a single eligible event for bumps and DMs. */
  private async processEvent(event: EligibleEvent): Promise<void> {
    await this.maybeBumpChannel(event);
    const hoursUntilStart =
      (new Date(event.startTime).getTime() - Date.now()) / (1000 * 60 * 60);
    if (hoursUntilStart > 24) {
      this.logger.debug(
        `Event ${event.id} starts in ${hoursUntilStart.toFixed(1)}h — bump sent, DMs deferred`,
      );
      return;
    }
    await this.maybeSendDMs(event);
  }

  /** Post channel bump if not already done. */
  private async maybeBumpChannel(event: EligibleEvent): Promise<void> {
    const bumpKey = `recruitment-bump:event:${event.id}`;
    const alreadySent = await this.dedupService.checkAndMarkSent(
      bumpKey,
      DEDUP_TTL_SECONDS,
    );
    if (!alreadySent) {
      await this.postChannelBump(event);
    }
  }

  /** Send recruitment DMs if not already done. */
  private async maybeSendDMs(event: EligibleEvent): Promise<void> {
    const dmKey = `recruitment-dm:event:${event.id}`;
    const alreadySent = await this.dedupService.checkAndMarkSent(
      dmKey,
      DEDUP_TTL_SECONDS,
    );
    if (alreadySent) {
      this.logger.debug(
        `Recruitment DMs already sent for event ${event.id}, skipping`,
      );
      return;
    }
    let recipientIds = await findRecipients(
      this.db,
      event.gameId,
      event.creatorId,
      event.id,
    );
    recipientIds = await this.filterAbsentUsers(recipientIds, event);
    if (recipientIds.length > 0) {
      await this.sendRecruitmentDMs(event, recipientIds);
    } else {
      this.logger.debug(
        `No recruitment reminder recipients for event ${event.id}`,
      );
    }
  }

  /** Filter out users with active absences covering the event date. */
  private async filterAbsentUsers(
    recipientIds: number[],
    event: EligibleEvent,
  ): Promise<number[]> {
    if (recipientIds.length === 0) return recipientIds;
    const absentUserIds = await findAbsentUsers(
      this.db,
      recipientIds,
      event.startTime,
    );
    if (absentUserIds.size > 0) {
      this.logger.debug(
        `Excluded ${absentUserIds.size} absent users from recruitment reminder for event ${event.id}`,
      );
      return recipientIds.filter((id) => !absentUserIds.has(id));
    }
    return recipientIds;
  }

  /** Resolve context needed for recruitment DMs. */
  private async resolveRecruitmentContext(event: EligibleEvent) {
    const [defaultTimezone, clientUrl, voice] = await Promise.all([
      this.settingsService.getDefaultTimezone().then((tz) => tz ?? 'UTC'),
      this.settingsService.getClientUrl(),
      this.notificationService.resolveVoiceForEvent(event.id),
    ]);
    const eventDate = new Date(event.startTime).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: defaultTimezone,
    });
    const signupSummary = buildSignupSummary(event);
    return { clientUrl, voice, eventDate, signupSummary };
  }

  /** Send recruitment reminder DMs to all eligible recipients. */
  private async sendRecruitmentDMs(
    event: EligibleEvent,
    recipientIds: number[],
  ): Promise<void> {
    const { clientUrl, voice, eventDate, signupSummary } =
      await this.resolveRecruitmentContext(event);
    const { message, discordMessage } = buildLiteralDmMessage(
      (esc) =>
        `Spots available for ${esc.text(event.gameName)}: ${esc.text(event.title)} on ${eventDate}. ${signupSummary} — sign up now!`,
    );
    const payload = {
      ...this.buildRecruitmentPayload(event, signupSummary, clientUrl, voice),
      [DISCORD_MESSAGE_KEY]: discordMessage,
    };
    await this.storeRecruitmentNotices(event, recipientIds, message, payload);
  }

  /**
   * One batch for every recipient (ROK-2380); a failed batch retries per
   * recipient. Opted-out or failed recipients get no row ("skipped"). An
   * all-failed batch is logged, never thrown, as the old
   * per-recipient `allSettled` never threw (the channel bump still posts).
   */
  private async storeRecruitmentNotices(
    event: EligibleEvent,
    recipientIds: number[],
    message: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      const rows = await this.notificationService.createManyIsolated(
        recipientIds.map((userId) => ({
          userId,
          type: 'recruitment_reminder' as const,
          title: `Spots Available — ${event.title}`,
          message,
          payload,
        })),
      );
      this.logger.log(
        `Recruitment reminders for event ${event.id}: ${rows.length} sent, ${recipientIds.length - rows.length} skipped (${recipientIds.length} recipients)`,
      );
    } catch (err: unknown) {
      this.logger.error(
        `Recruitment reminders for event ${event.id}: batch of ${recipientIds.length} failed: ${String(err)}`,
      );
    }
  }

  /** Build the recruitment notification payload. */
  private buildRecruitmentPayload(
    event: EligibleEvent,
    signupSummary: string,
    clientUrl: string,
    voice: EventVoicePayload,
  ): Record<string, unknown> {
    return {
      eventId: event.id,
      eventTitle: event.title,
      gameId: event.gameId,
      gameName: event.gameName,
      signupSummary,
      startTime: event.startTime,
      url: `${clientUrl}/events/${event.id}`,
      discordUrl: buildDiscordUrl(event),
      ...voice,
    };
  }

  /** Check whether a channel bump should be skipped for this event. */
  private shouldSkipBump(event: EligibleEvent): boolean {
    if (!this.discordBotClient.isConnected()) {
      this.logger.warn(
        `Bot not connected — skipping channel bump for event ${event.id}`,
      );
      return true;
    }
    if (
      event.maxAttendees !== null &&
      event.signupCount >= event.maxAttendees
    ) {
      this.logger.debug(
        `Event ${event.id} is now full — skipping channel bump`,
      );
      return true;
    }
    return false;
  }

  /** Resolve the settings the bump card needs, then build it. */
  private async buildBump(
    event: EligibleEvent,
  ): Promise<ReturnType<typeof buildBumpEmbed>> {
    const [clientUrl, defaultTimezone, branding] = await Promise.all([
      this.settingsService.getClientUrl(),
      this.settingsService.getDefaultTimezone().then((tz) => tz ?? 'UTC'),
      // Branding is cosmetic: a settings fault degrades the footer to the
      // chrome's default, it must never cancel the bump itself.
      this.settingsService.getBranding().catch(() => null),
    ]);
    return buildBumpEmbed(
      event,
      clientUrl,
      defaultTimezone,
      branding?.communityName ?? null,
    );
  }

  /**
   * Post a recruitment bump to the event's currently-bound channel (ROK-1335).
   * Never throws; resolves true only when the bump was posted and persisted.
   */
  private async postChannelBump(event: EligibleEvent): Promise<boolean> {
    if (this.shouldSkipBump(event)) return false;
    try {
      const { embed, row } = await this.buildBump(event);
      const targetChannelId = await resolveBumpChannel(
        this.channelResolver,
        event,
      );
      const message = await this.discordBotClient.sendEmbed(
        targetChannelId,
        embed,
        row,
      );
      await this.persistBumpMessageId(event, message.id, targetChannelId);
      this.logger.log(formatBumpLog(event, targetChannelId));
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `Failed to post channel bump for event ${event.id}: ${msg}`,
      );
      return false;
    }
  }

  /**
   * Persist the bump message ID. WHERE clause stays on ORIGINAL event.channelId
   * (row identity); bumpChannelId column records the actual bump target for
   * cleanup after a rebind. ROK-1335.
   */
  private async persistBumpMessageId(
    event: EligibleEvent,
    bumpMessageId: string,
    bumpChannelId: string,
  ): Promise<void> {
    await this.db
      .update(schema.discordEventMessages)
      .set({ bumpMessageId, bumpChannelId, updatedAt: new Date() })
      .where(
        and(
          eq(schema.discordEventMessages.eventId, event.id),
          eq(schema.discordEventMessages.channelId, event.channelId),
          announcementRowsOnly(),
        ),
      );
  }
}
