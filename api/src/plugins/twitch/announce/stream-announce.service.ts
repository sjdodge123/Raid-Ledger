/**
 * ROK-2412 / ROK-2415 / ROK-2462 — one go-live card per session in the
 * Stream Announcements Channel (an admin setting; unset ⇒ no posts, no
 * fallback). Eligibility, in order (first miss returns before any claim):
 * plugin active, bot connected, guild known, link eligible (re-read),
 * channel set. The post sits behind a Redis claim per (stream, channel); a
 * failed send is logged, its claim released, and never thrown.
 *
 * ROK-2462: the card is edited to ENDED when the stream stops, and a new
 * broadcast within the re-open window flips that same post back to LIVE
 * instead of posting again; a stream that returns under the same id re-opens
 * its card whatever the window. One player's events run in order (an id
 * change emits offline then live in one tick).
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { SettingsService } from '../../../settings/settings.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type {
  TwitchWentLiveEvent,
  TwitchWentOfflineEvent,
} from '../live/twitch-live.types';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import {
  ANNOUNCE_CLAIM_TTL_SECONDS,
  claimAnnounce,
  releaseAnnounce,
} from './stream-announce.dedupe';
import { getStreamAnnounceChannel } from './stream-announce-channel.helpers';
import {
  buildStreamAnnounceEmbed,
  buildStreamWatchRow,
  type StreamAnnounceChrome,
  type StreamAnnounceEmbedInput,
} from './stream-announce.embed';
import {
  readStreamPost,
  REOPEN_WINDOW_SECONDS,
  withinReopenWindow,
  writeStreamPost,
  type StreamPostRecord,
} from './stream-announce.post-store';
import {
  authorAvatarUrl,
  eligibleAuthor,
  loadAnnounceEligibility,
  loadLibraryCover,
  type AnnounceDb,
  type AnnounceLinkRow,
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
  /** The tail of each player's in-flight work, so their events run in order. */
  private readonly tails = new Map<number, Promise<void>>();

  constructor(
    private readonly registry: PluginRegistryService,
    private readonly clientService: DiscordBotClientService,
    @Inject(DrizzleAsyncProvider) private readonly db: AnnounceDb,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly settings: SettingsService,
  ) {}

  /** Announce one went-live event. Send failures are logged, not thrown. */
  announce(event: TwitchWentLiveEvent): Promise<void> {
    return this.inOrder(event.userId, () => this.announceNow(event));
  }

  /** Turn the player's live card into its ENDED half. Never posts. */
  ended(event: TwitchWentOfflineEvent): Promise<void> {
    return this.inOrder(event.userId, () => this.endedNow(event));
  }

  /** Run `task` after the player's earlier tasks; an earlier failure is not inherited. */
  private inOrder(userId: number, task: () => Promise<void>): Promise<void> {
    const prev = this.tails.get(userId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    this.tails.set(userId, next);
    const forget = (): void => {
      if (this.tails.get(userId) === next) this.tails.delete(userId);
    };
    void next.then(forget, forget);
    return next;
  }

  private async announceNow(event: TwitchWentLiveEvent): Promise<void> {
    if (this.readyGuild() === null) return;
    const row = await loadAnnounceEligibility(this.db, event.userId);
    const authorName = eligibleAuthor(row, event.twitchUserId);
    if (row === null || authorName === null) {
      this.logger.debug(`user ${event.userId} not eligible for announce`);
      return;
    }
    const channelId = await getStreamAnnounceChannel(this.settings);
    if (channelId === null) {
      this.logger.debug('stream announce skipped: no channel set');
      return;
    }
    if (!(await claimAnnounce(this.redis, event.streamId, channelId))) {
      await this.resume(event, channelId);
      return;
    }
    try {
      const input = await this.embedInput(event, row, authorName);
      await this.postOrReopen(event.userId, channelId, input);
    } catch (err: unknown) {
      await this.sendFailed(event.streamId, channelId, err);
    }
  }

  /**
   * An already-announced stream came back (Helix dropped it for a tick, so
   * its card was edited to ENDED): flip that card back to LIVE. Never posts.
   */
  private async resume(
    event: TwitchWentLiveEvent,
    channelId: string,
  ): Promise<void> {
    try {
      const prior = await readStreamPost(this.redis, event.userId);
      if (prior === null || prior.endedAt === null) return;
      if (prior.input.streamId !== event.streamId) return;
      const next = { ...prior.input, title: event.title };
      const chrome = await this.chrome();
      await this.reopen(event.userId, prior, channelId, next, chrome, true);
    } catch (err: unknown) {
      this.logger.warn(`stream resume failed: ${String(err)}`);
    }
  }

  /**
   * The connected guild, or null when the plugin or the bot is off. Only a
   * readiness gate: the channel comes from the setting, not the guild.
   */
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

  private async embedInput(
    event: TwitchWentLiveEvent,
    row: AnnounceLinkRow,
    authorName: string,
  ): Promise<StreamAnnounceEmbedInput> {
    return {
      authorName,
      login: event.login,
      displayName: event.displayName,
      title: event.title,
      gameName: event.gameName,
      startedAt: event.startedAt,
      streamId: event.streamId,
      avatarUrl: authorAvatarUrl(row),
      coverUrl: await loadLibraryCover(this.db, event.gameId),
    };
  }

  /** Footer community name and the zone of the ended card's clock times. */
  private async chrome(): Promise<StreamAnnounceChrome> {
    const [branding, timezone] = await Promise.all([
      this.settings.getBranding(),
      this.settings.getDefaultTimezone(),
    ]);
    return { communityName: branding.communityName, timezone };
  }

  /** Re-open the player's recent post when allowed; otherwise post a new card. */
  private async postOrReopen(
    userId: number,
    channelId: string,
    input: StreamAnnounceEmbedInput,
  ): Promise<void> {
    const chrome = await this.chrome();
    const prior = await readStreamPost(this.redis, userId);
    if (prior && (await this.reopen(userId, prior, channelId, input, chrome))) {
      return;
    }
    // A post still marked live belongs to a stream whose end was never seen.
    if (prior && prior.endedAt === null)
      await this.editEnded(prior, null, chrome);
    const embed = buildStreamAnnounceEmbed(input, { kind: 'live' }, chrome);
    const row = buildStreamWatchRow(input.login) ?? undefined;
    const message = await this.clientService.sendEmbed(channelId, embed, row);
    const record = { channelId, messageId: message.id, input, endedAt: null };
    await this.remember(userId, record);
  }

  /**
   * Flip an ended post back to LIVE (same channel, inside the window). The
   * session keeps its first start time. False ⇒ the caller posts a new card.
   */
  private async reopen(
    userId: number,
    prior: StreamPostRecord,
    channelId: string,
    next: StreamAnnounceEmbedInput,
    chrome: StreamAnnounceChrome,
    sameStream = false,
  ): Promise<boolean> {
    if (prior.channelId !== channelId) return false;
    const open = sameStream || withinReopenWindow(prior.endedAt, Date.now());
    if (!open) return false;
    const input = { ...next, startedAt: prior.input.startedAt };
    const embed = buildStreamAnnounceEmbed(input, { kind: 'live' }, chrome);
    const row = buildStreamWatchRow(input.login) ?? undefined;
    const id = prior.messageId;
    try {
      await this.clientService.editEmbed(channelId, id, embed, row);
    } catch (err: unknown) {
      this.logger.debug(`re-open failed (code ${errorCode(err)}); new post`);
      return false;
    }
    await this.remember(userId, { ...prior, input, endedAt: null });
    return true;
  }

  /**
   * Keep a live post for as long as its stream's claim lives (20 h). The card
   * is already in Discord, so a failed write is logged and never thrown: a
   * throw would release the claim and let the same stream post twice.
   */
  private async remember(
    userId: number,
    record: StreamPostRecord,
  ): Promise<void> {
    const ttl = ANNOUNCE_CLAIM_TTL_SECONDS;
    try {
      await writeStreamPost(this.redis, userId, record, ttl);
    } catch (err: unknown) {
      this.logger.warn(`remembering the stream post failed: ${String(err)}`);
    }
  }

  private async endedNow(event: TwitchWentOfflineEvent): Promise<void> {
    if (!this.clientService.isConnected()) return;
    const prior = await readStreamPost(this.redis, event.userId);
    if (prior === null || prior.endedAt !== null) return;
    if (prior.input.streamId !== event.streamId) return;
    const endedAt = new Date().toISOString();
    await this.editEnded(prior, endedAt, await this.chrome());
    const record = { ...prior, endedAt };
    await writeStreamPost(
      this.redis,
      event.userId,
      record,
      REOPEN_WINDOW_SECONDS,
    );
  }

  /** Edit a post to its ENDED half (no button). A failed edit is logged. */
  private async editEnded(
    post: StreamPostRecord,
    endedAt: string | null,
    chrome: StreamAnnounceChrome,
  ): Promise<void> {
    const state = { kind: 'ended', endedAt } as const;
    const embed = buildStreamAnnounceEmbed(post.input, state, chrome);
    try {
      await this.clientService.editEmbed(post.channelId, post.messageId, embed);
    } catch (err: unknown) {
      this.logger.warn(
        `stream ended edit in ${post.channelId} failed (code ${errorCode(err)})`,
      );
    }
  }

  /** Log a failed post and give its claim back so a later went-live retries. */
  private async sendFailed(
    streamId: string,
    channelId: string,
    err: unknown,
  ): Promise<void> {
    this.logger.warn(
      `stream announce to ${channelId} failed (code ${errorCode(err)})`,
    );
    await releaseAnnounce(this.redis, streamId, channelId).catch(
      (relErr: unknown) =>
        this.logger.warn(`releasing announce claim failed: ${String(relErr)}`),
    );
  }
}
