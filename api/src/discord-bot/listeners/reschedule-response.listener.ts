import { Injectable, Inject, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { eq, and } from 'drizzle-orm';
import {
  MessageFlags,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import * as schema from '../../drizzle/schema';
import { SignupsService } from '../../events/signups.service';
import { CharactersService } from '../../characters/characters.service';
import {
  DISCORD_BOT_EVENTS,
  RESCHEDULE_BUTTON_IDS,
} from '../discord-bot.constants';
import { DiscordBotClientService } from '../discord-bot-client.service';
import { EmbedSyncQueueService } from '../queues/embed-sync.queue';
import { DiscordEmojiService } from '../services/discord-emoji.service';
import { SettingsService } from '../../settings/settings.service';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import type { RescheduleDeps } from './reschedule-response.helpers';
import {
  DiscordListenerBinding,
  gatewayBinding,
} from './discord-listener-binding';
import {
  isRescheduleAction,
  isSelectAction,
  parseRoleSelectParts,
  lookupRescheduleEvent,
  findLinkedUserByDiscordId,
  replyIfEventEnded,
  dmEditFor,
  selectDmEditFor,
  editDmEmbed,
} from './reschedule-response.helpers';
import {
  editClearingMenu,
  editPlain,
  isRescheduleRefusedStatus,
  replyIfDeparted,
  RESCHEDULE_DECLINE_DEPARTED_REPLY,
  replyRescheduleError,
  validateRescheduleSignup,
} from './reschedule-reactivation.helpers';
import {
  handleLinkedConfirm,
  handleUnlinkedConfirm,
  handleLinkedTentative,
  handleUnlinkedTentative,
} from './reschedule-confirm.handlers';
import {
  handleCharacterSelect as doCharSelect,
  handleRoleSelect as doRoleSelect,
  type SelectCtx,
} from './reschedule-roster.handlers';
import { routeRescheduleBack } from './reschedule-back.handlers';
import { replyIfStaleRescheduleDm } from './reschedule-response.stale-dm.helpers';
import { emitSignupUpdated } from './reschedule-signup-emit.helpers';
import { LFG_BLOCKED_REPLY } from '../commands/lfg.command.helpers';

/** The linked / unlinked handlers of one attending button. */
interface AttendingHandlers {
  linked: typeof handleLinkedConfirm;
  unlinked: typeof handleUnlinkedConfirm;
}

/**
 * Handles Confirm / Decline button interactions on reschedule DMs (ROK-537).
 */
@Injectable()
export class RescheduleResponseListener {
  private readonly logger = new Logger(RescheduleResponseListener.name);
  private readonly binding = new DiscordListenerBinding(
    this.logger,
    'reschedule response interactions',
  );

  constructor(
    @Inject(DrizzleAsyncProvider)
    private db: PostgresJsDatabase<typeof schema>,
    private readonly clientService: DiscordBotClientService,
    private readonly signupsService: SignupsService,
    private readonly charactersService: CharactersService,
    private readonly embedSyncQueue: EmbedSyncQueueService,
    private readonly emojiService: DiscordEmojiService,
    private readonly activityLog: ActivityLogService,
    private readonly eventEmitter: EventEmitter2,
    private readonly settingsService: SettingsService,
  ) {}

  private get deps(): RescheduleDeps {
    return {
      db: this.db,
      signupsService: this.signupsService,
      charactersService: this.charactersService,
      embedSyncQueue: this.embedSyncQueue,
      emojiService: this.emojiService,
      activityLog: this.activityLog,
      eventEmitter: this.eventEmitter,
      logger: this.logger,
      settingsService: this.settingsService,
    };
  }

  @OnEvent(DISCORD_BOT_EVENTS.CONNECTED)
  onBotConnected(): void {
    this.binding.attachToClient(this.clientService.getClient(), [
      gatewayBinding('interactionCreate', (interaction) => {
        if (interaction.isButton())
          void this.handleButtonInteraction(interaction);
        else if (interaction.isStringSelectMenu())
          void this.handleSelectMenuInteraction(interaction);
      }),
    ]);
  }

  /** Drop the handler so a reconnect re-attaches to the live client. */
  @OnEvent(DISCORD_BOT_EVENTS.DISCONNECTED)
  onBotDisconnected(): void {
    this.binding.detach();
  }

  private async handleButtonInteraction(i: ButtonInteraction): Promise<void> {
    if (routeRescheduleBack(i, this.deps)) return;
    const parts = i.customId.split(':');
    if (parts.length !== 2) return;
    const [action, idStr] = parts;
    if (action === undefined || idStr === undefined) return;
    const eventId = parseInt(idStr, 10);
    if (isNaN(eventId) || !isRescheduleAction(action)) return;
    try {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
    } catch {
      return;
    }
    try {
      await this.routeButton(action, i, eventId);
    } catch (error) {
      const label = `Reschedule error event ${eventId}`;
      await replyRescheduleError(i, error, this.logger, label, editPlain);
    }
  }

  private async routeButton(
    action: string,
    interaction: ButtonInteraction,
    eventId: number,
  ): Promise<void> {
    if (action === RESCHEDULE_BUTTON_IDS.CONFIRM) {
      await this.handleConfirm(interaction, eventId);
    } else if (action === RESCHEDULE_BUTTON_IDS.TENTATIVE) {
      await this.handleTentative(interaction, eventId);
    } else {
      await this.handleDecline(interaction, eventId);
    }
  }

  private async handleConfirm(
    i: ButtonInteraction,
    eventId: number,
  ): Promise<void> {
    await this.respondAttending(i, eventId, {
      linked: handleLinkedConfirm,
      unlinked: handleUnlinkedConfirm,
    });
  }

  private async handleTentative(
    i: ButtonInteraction,
    eventId: number,
  ): Promise<void> {
    await this.respondAttending(i, eventId, {
      linked: handleLinkedTentative,
      unlinked: handleUnlinkedTentative,
    });
  }

  /**
   * Confirm / Tentative. TECH-DEBT T5: `NotDeactivatedGuard` guards the HTTP
   * routes only, so a banned or deactivated account is refused here.
   */
  private async respondAttending(
    i: ButtonInteraction,
    eventId: number,
    on: AttendingHandlers,
  ): Promise<void> {
    const v = await validateRescheduleSignup(this.deps, i, eventId);
    if (!v) return;
    if (await replyIfEventEnded(i, v.event)) return;
    if (await replyIfDeparted(i, v.signup.status)) return; // ROK-2329
    const linkedUser = await findLinkedUserByDiscordId(this.db, i.user.id);
    if (linkedUser && (linkedUser.bannedAt || linkedUser.deactivatedAt)) {
      await i.editReply({ content: LFG_BLOCKED_REPLY });
      return;
    }
    if (await replyIfStaleRescheduleDm(i, v.event, this.settingsService)) {
      return; // ROK-2435
    }
    const ctx = {
      deps: this.deps,
      interaction: i,
      event: v.event,
      editDm: dmEditFor(this.logger),
    };
    if (linkedUser) await on.linked(ctx, linkedUser);
    else await on.unlinked(ctx);
  }

  private async handleDecline(
    i: ButtonInteraction,
    eventId: number,
  ): Promise<void> {
    const v = await validateRescheduleSignup(this.deps, i, eventId);
    if (!v) return;
    if (isRescheduleRefusedStatus(v.signup.status)) {
      // ROK-2406: a departed row keeps its attended credit.
      await i.editReply({ content: RESCHEDULE_DECLINE_DEPARTED_REPLY });
      return;
    }
    await this.db
      .update(schema.eventSignups)
      .set({ status: 'declined', roachedOutAt: null })
      .where(eq(schema.eventSignups.id, v.signup.id));
    await this.db
      .delete(schema.rosterAssignments)
      .where(
        and(
          eq(schema.rosterAssignments.eventId, eventId),
          eq(schema.rosterAssignments.signupId, v.signup.id),
        ),
      );
    if (v.signup.status !== 'declined') {
      const action = 'reschedule_decline';
      emitSignupUpdated(this.deps, { eventId, signupId: v.signup.id, action });
    }
    await i.editReply({
      content: `You've been removed from **${v.event.title}**. No worries!`,
    });
    await editDmEmbed(i, 'declined', this.logger);
    await this.embedSyncQueue.enqueue(eventId, 'reschedule-decline');
  }

  private async handleSelectMenuInteraction(
    i: StringSelectMenuInteraction,
  ): Promise<void> {
    const parts = i.customId.split(':');
    const [action, idStr] = parts;
    if (parts.length > 4 || action === undefined || idStr === undefined) return;
    const eventId = parseInt(idStr, 10);
    if (isNaN(eventId) || !isSelectAction(action)) return;
    try {
      await i.deferUpdate();
    } catch {
      return;
    }
    try {
      if (action === RESCHEDULE_BUTTON_IDS.CHARACTER_SELECT) {
        const status =
          parts[2] === 'tentative' ? ('tentative' as const) : undefined;
        await this.handleCharacterSelect(i, eventId, status);
      } else {
        const { characterId, signupStatus } = parseRoleSelectParts(parts);
        await this.handleRoleSelect(i, eventId, characterId, signupStatus);
      }
    } catch (error) {
      const label = `Select error event ${eventId}`;
      const edit = editClearingMenu;
      await replyRescheduleError(i, error, this.logger, label, edit);
    }
  }

  private makeSelectCtx(
    i: StringSelectMenuInteraction,
    eventId: number,
  ): SelectCtx {
    return {
      deps: this.deps,
      interaction: i,
      eventId,
      lookupEvent: (id) => lookupRescheduleEvent(this.db, id),
      editDm: selectDmEditFor(this.logger),
    };
  }

  private async handleCharacterSelect(
    i: StringSelectMenuInteraction,
    eventId: number,
    signupStatus?: 'tentative',
  ): Promise<void> {
    await doCharSelect(this.makeSelectCtx(i, eventId), signupStatus);
  }

  private async handleRoleSelect(
    i: StringSelectMenuInteraction,
    eventId: number,
    characterId?: string,
    signupStatus?: 'tentative',
  ): Promise<void> {
    await doRoleSelect(
      this.makeSelectCtx(i, eventId),
      characterId,
      signupStatus,
    );
  }
}
