/**
 * ROK-2412 — posts one go-live embed per bound `stream-announcements` channel.
 * Eligibility, in order (first miss returns before any claim): plugin active,
 * bot connected, guild known, link eligible (re-read), channels bound. Then
 * channels are posted sequentially, each behind its own Redis claim; a failed
 * send releases its claim and the next channel still posts.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { EmbedBuilder } from 'discord.js';
import type Redis from 'ioredis';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { TwitchWentLiveEvent } from '../live/twitch-live.types';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { claimAnnounce, releaseAnnounce } from './stream-announce.dedupe';
import { buildStreamAnnounceEmbed } from './stream-announce.embed';
import {
  eligibleAuthor,
  loadAnnounceEligibility,
  streamAnnounceChannels,
  type AnnounceDb,
} from './stream-announce.queries';

/** A Discord API error code when the error carries one. */
function errorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String(err.code);
  }
  return 'unknown';
}

@Injectable()
export class StreamAnnounceService {
  private readonly logger = new Logger(StreamAnnounceService.name);

  constructor(
    private readonly registry: PluginRegistryService,
    private readonly clientService: DiscordBotClientService,
    @Inject(DrizzleAsyncProvider) private readonly db: AnnounceDb,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** Announce one went-live event. Send failures are logged, not thrown. */
  async announce(event: TwitchWentLiveEvent): Promise<void> {
    const guildId = this.readyGuild();
    if (guildId === null) return;
    const row = await loadAnnounceEligibility(this.db, event.userId);
    const authorName = eligibleAuthor(row, event.twitchUserId);
    if (authorName === null) {
      this.logger.debug(`user ${event.userId} not eligible for announce`);
      return;
    }
    const channels = await streamAnnounceChannels(this.db, guildId);
    if (channels.length === 0) return;
    const embed = buildStreamAnnounceEmbed({ ...event, authorName });
    for (const channelId of channels) {
      await this.postOnce(event.streamId, channelId, embed);
    }
  }

  /** The guild to post in, or null when the plugin or the bot is off. */
  private readyGuild(): string | null {
    if (!this.registry.isActive(TWITCH_PLUGIN_ID)) {
      this.logger.debug('stream announce skipped: plugin inactive');
      return null;
    }
    if (!this.clientService.isConnected()) {
      this.logger.debug('stream announce skipped: bot offline');
      return null;
    }
    return this.clientService.getGuildId();
  }

  private async postOnce(
    streamId: string,
    channelId: string,
    embed: EmbedBuilder,
  ): Promise<void> {
    if (!(await claimAnnounce(this.redis, streamId, channelId))) return;
    try {
      await this.clientService.sendEmbed(channelId, embed);
    } catch (err: unknown) {
      this.logger.warn(
        `stream announce to ${channelId} failed (code ${errorCode(err)})`,
      );
      await releaseAnnounce(this.redis, streamId, channelId).catch(
        (relErr: unknown) =>
          this.logger.warn(
            `releasing announce claim failed: ${String(relErr)}`,
          ),
      );
    }
  }
}
