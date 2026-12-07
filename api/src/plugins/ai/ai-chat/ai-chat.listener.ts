import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Message, Interaction, ButtonInteraction } from 'discord.js';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { DISCORD_BOT_EVENTS } from '../../../discord-bot/discord-bot.constants';
import {
  DiscordListenerBinding,
  gatewayBinding,
} from '../../../discord-bot/listeners/discord-listener-binding';
import { AiChatService, AiChatResponse } from './ai-chat.service';
import {
  AI_CHAT_DISABLED_COPY,
  AI_CHAT_PREFIX,
  parseAiCustomId,
} from './ai-chat.constants';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { AI_MANIFEST } from '../ai-manifest';

/**
 * Listens for Discord DMs and AI chat button interactions.
 * Delegates all logic to AiChatService. Both gateway callbacks go through
 * `handleDm` / `handleButton`, which check the AI plugin is active
 * (ROK-2354; recognised by the ROK-2365 plugin-scope guard, ROK-2399).
 */
@Injectable()
export class AiChatListener {
  private readonly logger = new Logger(AiChatListener.name);
  private readonly binding = new DiscordListenerBinding(
    this.logger,
    'AI chat DMs and buttons',
  );

  constructor(
    private readonly clientService: DiscordBotClientService,
    private readonly aiChatService: AiChatService,
    private readonly plugins: PluginRegistryService,
  ) {}

  @OnEvent(DISCORD_BOT_EVENTS.CONNECTED)
  onBotConnected(): void {
    this.binding.attachToClient(this.clientService.getClient(), [
      gatewayBinding('messageCreate', (msg) => {
        if (this.isDmFromUser(msg)) void this.handleDm(msg);
      }),
      gatewayBinding('interactionCreate', (interaction) => {
        if (this.isAiButton(interaction)) void this.handleButton(interaction);
      }),
    ]);
  }

  /** Drop the handlers so a reconnect re-attaches to the live client. */
  @OnEvent(DISCORD_BOT_EVENTS.DISCONNECTED)
  onBotDisconnected(): void {
    this.binding.detach();
  }

  private isDmFromUser(msg: Message): boolean {
    return !msg.author.bot && msg.channel.isDMBased();
  }

  private isAiButton(
    interaction: Interaction,
  ): interaction is ButtonInteraction {
    if (!interaction.isButton()) return false;
    return interaction.customId.startsWith(`${AI_CHAT_PREFIX}:`);
  }

  /** Answer one DM. Silent while the AI plugin is off (ROK-2354). */
  async handleDm(msg: Message): Promise<void> {
    if (!this.plugins.isActive(AI_MANIFEST.id)) return;
    try {
      const res = await this.aiChatService.handleInteraction(
        msg.author.id,
        msg.content,
      );
      if (!res) return; // feature disabled — ignore DM silently
      await msg.reply(this.buildReplyPayload(res));
    } catch (err) {
      this.logger.error('Error handling AI chat DM', err);
    }
  }

  /** Answer one `ai:*` press; refuses ephemerally while the plugin is off. */
  async handleButton(interaction: ButtonInteraction): Promise<void> {
    try {
      const path = parseAiCustomId(interaction.customId);
      if (!path) return;
      await interaction.deferReply({ ephemeral: true });
      if (!this.plugins.isActive(AI_MANIFEST.id)) {
        await interaction.editReply({ content: AI_CHAT_DISABLED_COPY });
        return;
      }
      const res = await this.aiChatService.handleInteraction(
        interaction.user.id,
        undefined,
        interaction.customId,
      );
      if (!res) {
        await interaction.editReply({ content: AI_CHAT_DISABLED_COPY });
        return;
      }
      await interaction.editReply(this.buildReplyPayload(res));
    } catch (err) {
      this.logger.error('Error handling AI chat button', err);
    }
  }

  /** Build a Discord reply payload with content + button rows. */
  private buildReplyPayload(res: AiChatResponse) {
    return res.rows.length > 0
      ? { content: res.content, components: res.rows }
      : { content: res.content };
  }
}
