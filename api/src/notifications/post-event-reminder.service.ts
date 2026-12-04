import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { EmbedBuilder } from 'discord.js';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import * as schema from '../drizzle/schema';
import { DiscordBotClientService } from '../discord-bot/discord-bot-client.service';
import { PugInviteService } from '../discord-bot/services/pug-invite.service';
import { SettingsService } from '../settings/settings.service';
import { CronJobService } from '../cron-jobs/cron-job.service';
import { ActiveEventCacheService } from '../events/active-event-cache.service';
import {
  createDmEmbed,
  type DmEmbed,
} from '../discord-bot/embeds/embed-chrome.helpers';
import { NOTIFICATION_EMBED_AUTHORS } from './notification-embed.helpers';
import {
  escapeDmName,
  neutraliseMaskedLinks,
} from './notification-embed.discord-text';
import { isDiscordDmMuted } from './discord-dm-mute.helpers';

/**
 * Post-event PUG onboarding reminder service (ROK-403).
 *
 * Runs every 60 seconds, checking for events that ended ~15 minutes ago.
 * For each recently ended event, finds PUG participants who haven't completed
 * their Raid Ledger onboarding and sends a Discord DM reminder with a link
 * to the FTE wizard and optionally a server invite.
 */
@Injectable()
export class PostEventReminderService {
  private readonly logger = new Logger(PostEventReminderService.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private db: PostgresJsDatabase<typeof schema>,
    private readonly clientService: DiscordBotClientService,
    private readonly pugInviteService: PugInviteService,
    private readonly settingsService: SettingsService,
    private readonly cronJobService: CronJobService,
    @Optional()
    @Inject(ActiveEventCacheService)
    private readonly eventCache: ActiveEventCacheService | null,
  ) {}

  /**
   * Cron: runs every 60 seconds — checks for events that ended ~15 minutes ago
   * and sends onboarding reminders to qualifying PUG participants.
   */
  @Cron('5 */1 * * * *', {
    name: 'PostEventReminderService_handlePostEventReminders',
  })
  async handlePostEventReminders(): Promise<void> {
    await this.cronJobService.executeWithTracking(
      'PostEventReminderService_handlePostEventReminders',
      () => this.processPostEventReminders(),
    );
  }

  /** Core logic for post-event PUG reminder processing. */
  private async processPostEventReminders(): Promise<void | false> {
    if (!this.clientService.isConnected()) return false;
    const POST_EVENT_WINDOW_MS = 16 * 60 * 1000;
    if (this.eventCache) {
      const recent = this.eventCache.getRecentlyEndedEvents(
        new Date(),
        POST_EVENT_WINDOW_MS,
      );
      if (recent.length === 0) return false;
    }
    this.logger.debug('Running post-event PUG reminder check...');

    const qualifyingPugs = await this.findQualifyingPugs();
    if (qualifyingPugs.length === 0) return false;

    this.logger.log(
      `Found ${qualifyingPugs.length} qualifying PUGs for post-event reminder`,
    );
    const clientUrl = await this.settingsService.getClientUrl();
    const branding = await this.settingsService.getBranding();
    const communityName = branding.communityName || 'Raid Ledger';

    for (const pug of qualifyingPugs) {
      await this.sendPostEventReminder(pug, clientUrl, communityName);
    }
  }

  /** Find qualifying PUG slots for post-event reminders. */
  private async findQualifyingPugs() {
    return this.db.execute<{
      pug_slot_id: string;
      event_id: number;
      event_title: string;
      discord_user_id: string | null;
      claimed_by_user_id: number | null;
      user_discord_id: string | null;
      username: string | null;
    }>(sql`
      SELECT ps.id AS pug_slot_id, ps.event_id, e.title AS event_title,
        ps.discord_user_id, ps.claimed_by_user_id, u.discord_id AS user_discord_id, u.username
      FROM pug_slots ps
      JOIN events e ON e.id = ps.event_id
      LEFT JOIN users u ON u.id = ps.claimed_by_user_id
      WHERE upper(e.duration) BETWEEN (now() - interval '16 minutes') AND (now() - interval '14 minutes')
        AND ps.status IN ('accepted', 'claimed') AND e.cancelled_at IS NULL AND e.rescheduling_poll_id IS NULL
        AND (u.onboarding_completed_at IS NULL OR ps.claimed_by_user_id IS NULL)
        AND ps.id NOT IN (SELECT pug_slot_id FROM post_event_reminders_sent)
    `);
  }

  /** Resolve a usable Discord ID for a PUG, or null if invalid. */
  private resolvePugDiscordId(pug: {
    pug_slot_id: string;
    user_discord_id: string | null;
    discord_user_id: string | null;
  }): string | null {
    const discordId = pug.user_discord_id || pug.discord_user_id;
    if (!discordId) {
      this.logger.debug(
        `No Discord ID for PUG slot ${pug.pug_slot_id}, skipping`,
      );
      return null;
    }
    if (discordId.startsWith('local:') || discordId.startsWith('unlinked:'))
      return null;
    return discordId;
  }

  /** Send a post-event onboarding reminder DM to a single PUG. */
  private async sendPostEventReminder(
    pug: {
      pug_slot_id: string;
      event_id: number;
      event_title: string;
      discord_user_id: string | null;
      claimed_by_user_id: number | null;
      user_discord_id: string | null;
      username: string | null;
    },
    clientUrl: string | null,
    communityName: string,
  ): Promise<void> {
    const discordId = this.resolvePugDiscordId(pug);
    if (!discordId) return;
    // ROK-2317: the dedup row is written BEFORE the switch check on purpose, so
    // it now means "handled", not "sent": a muted slot gets a row too. The
    // reminder window closes ~2 min later, so one decision per slot is enough.
    if (!(await this.trackReminderSent(pug))) return;
    if (await this.isPostEventDmMuted(pug, discordId)) return;
    const embed = await this.buildPostEventEmbed(
      pug,
      discordId,
      clientUrl,
      communityName,
    );
    await this.sendPostEventDM(discordId, embed, pug);
  }

  /**
   * ROK-2317: account holders follow Post-Event Follow-Ups; no account => sends.
   * A claimed slot is checked against the claiming account (it may be a local
   * account with no Discord link); otherwise by the slot's Discord id.
   */
  private async isPostEventDmMuted(
    pug: { pug_slot_id: string; claimed_by_user_id: number | null },
    discordId: string,
  ): Promise<boolean> {
    const recipient =
      pug.claimed_by_user_id != null
        ? { userId: pug.claimed_by_user_id }
        : { discordId };
    if (!(await isDiscordDmMuted(this.db, recipient, 'post_event_followup')))
      return false;
    this.logger.debug(`Post-event DM muted for slot ${pug.pug_slot_id}`);
    return true;
  }

  /** Insert dedup record for post-event reminder. True the first time this slot is processed. */
  private async trackReminderSent(pug: {
    event_id: number;
    pug_slot_id: string;
  }): Promise<boolean> {
    const result = await this.db
      .insert(schema.postEventRemindersSent)
      .values({ eventId: pug.event_id, pugSlotId: pug.pug_slot_id })
      .onConflictDoNothing({
        target: [
          schema.postEventRemindersSent.eventId,
          schema.postEventRemindersSent.pugSlotId,
        ],
      })
      .returning();
    return result.length > 0;
  }

  /** Build the post-event reminder embed with optional invite link. */
  private async buildPostEventEmbed(
    pug: { event_id: number; event_title: string; username: string | null },
    discordId: string,
    clientUrl: string | null,
    communityName: string,
  ): Promise<DmEmbed> {
    // ROK-2409: the name and title are user text; the links are the bot's.
    const name = pug.username ? escapeDmName(pug.username) : 'there';
    const lines = [
      `Hey **${name}**! Thanks for joining **${neutraliseMaskedLinks(pug.event_title)}**`,
      '',
    ];
    if (clientUrl)
      lines.push(
        "Finish setting up your Raid Ledger profile so you're ready for the next one:",
        `[Complete your setup](${clientUrl}/onboarding?rerun=1)`,
      );
    await this.appendServerInvite(
      lines,
      discordId,
      pug.event_id,
      communityName,
    );
    // ROK-1477 A8: the event is over and nothing is asked of the reader, so
    // this is `done` (slate) rather than the old amber REMINDER. The bespoke
    // `setFooter({ text: communityName })` is dropped — the chrome writes it.
    return createDmEmbed({
      state: 'done',
      authorLine: NOTIFICATION_EMBED_AUTHORS.POST_EVENT_THANKS,
      communityName,
    })
      .setTitle('Thanks for joining!')
      .setDescription(lines.join('\n'));
  }

  /** Append server invite link if user is not in the guild. */
  private async appendServerInvite(
    lines: string[],
    discordId: string,
    eventId: number,
    communityName: string,
  ): Promise<void> {
    if (await this.clientService.isGuildMember(discordId)) return;
    const inviteUrl = await this.pugInviteService.generateServerInvite(eventId);
    if (inviteUrl)
      lines.push(
        '',
        `Join the **${communityName}** Discord to stay in the loop:`,
        inviteUrl,
      );
  }

  /** Send the embed DM with error handling. */
  private async sendPostEventDM(
    discordId: string,
    embed: EmbedBuilder,
    pug: { event_id: number; pug_slot_id: string },
  ): Promise<void> {
    try {
      await this.clientService.sendEmbedDM(discordId, embed);
      this.logger.log(
        `Sent post-event reminder to ${discordId} for event ${pug.event_id} (slot: ${pug.pug_slot_id})`,
      );
    } catch (error) {
      this.logger.warn(
        `Failed to send post-event reminder to ${discordId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }
}
