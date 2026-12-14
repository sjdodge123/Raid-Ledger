import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import { COMPARE_AND_DELETE_LUA } from '../../../common/redis-lease';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { TwitchAppTokenService } from './twitch-app-token.service';
import { fetchLiveStreams } from './twitch-helix-streams.helpers';
import { diffLiveSets } from './twitch-live-diff.helpers';
import {
  loadTwitchLinkRows,
  mapStreamsToEntries,
  type MappedLiveSet,
} from './twitch-live-map.helpers';
import {
  publishLiveSnapshotIfLockHeld,
  readLiveSnapshot,
} from './twitch-live-snapshot.helpers';
import {
  TWITCH_LIVE_KEY,
  TWITCH_LIVE_LOCK_KEY,
  TWITCH_LIVE_LOCK_TTL_SECONDS,
} from './twitch-live.constants';
import {
  TWITCH_STREAM_EVENTS,
  type TwitchLiveSetEntry,
  type TwitchLiveSnapshot,
  type TwitchWentLiveEvent,
  type TwitchWentOfflineEvent,
} from './twitch-live.types';

export type TwitchPollOutcome =
  | { status: 'inactive' | 'no-credentials' | 'locked' | 'failed' }
  | { status: 'ran'; live: number; transitions: number };

/**
 * ROK-2410 — one tick of the Twitch live poll. Gates in order: plugin
 * inactive, no credentials (both also DEL the live key, no events), lock held.
 * Then load → Helix → map → SET `twitch:live:v1` EX 300 → diff → events.
 * A failed Helix batch keeps the previous key and emits nothing. The SET is
 * fenced on the lock in one Lua script (ROK-2425): a tick whose Helix fetch
 * outlived the 110 s lease publishes nothing and emits nothing.
 */
@Injectable()
export class TwitchLivePollService {
  private readonly logger = new Logger(TwitchLivePollService.name);

  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly registry: PluginRegistryService,
    private readonly tokens: TwitchAppTokenService,
    private readonly events: EventEmitter2,
  ) {}

  /** The current live set, or null when no tick has written one (or it expired). */
  getLiveSnapshot(): Promise<TwitchLiveSnapshot | null> {
    return readLiveSnapshot(this.redis);
  }

  /** DEL the live key: the inactive-plugin tick (ROK-2446) and runTick's own gates. */
  async clearLiveSnapshot(): Promise<void> {
    await this.redis.del(TWITCH_LIVE_KEY);
  }

  async runTick(now: Date = new Date()): Promise<TwitchPollOutcome> {
    if (!this.registry.isActive(TWITCH_PLUGIN_ID)) {
      await this.clearLiveSnapshot();
      return { status: 'inactive' };
    }
    if (!(await this.tokens.hasCredentials())) {
      await this.clearLiveSnapshot();
      return { status: 'no-credentials' };
    }
    const lockValue = randomUUID();
    const acquired = await this.redis.set(
      TWITCH_LIVE_LOCK_KEY,
      lockValue,
      'EX',
      TWITCH_LIVE_LOCK_TTL_SECONDS,
      'NX',
    );
    if (acquired !== 'OK') return { status: 'locked' };
    try {
      return await this.pollLocked(now, lockValue);
    } finally {
      await this.releaseLock(lockValue);
    }
  }

  private async pollLocked(
    now: Date,
    lockValue: string,
  ): Promise<TwitchPollOutcome> {
    const mapped = await this.fetchMapped();
    if (!mapped) return { status: 'failed' };
    const published = await publishLiveSnapshotIfLockHeld(
      this.redis,
      lockValue,
      { at: now.toISOString(), entries: mapped.entries },
    );
    if (!published.written) {
      this.logger.warn(
        'Twitch live poll lost its lock during the Helix fetch; not publishing',
      );
      return { status: 'locked' };
    }
    // Only the Redis write is fenced. The renames (Postgres) and the
    // in-process emits below run after the script returned and cannot join
    // it; they are ordered after a write that won, which is what matters.
    await this.applyRenames(mapped.renames);
    const prev = published.prev;
    const transitions = diffLiveSets(prev?.entries ?? [], mapped.entries);
    for (const t of transitions) {
      if (t.kind === 'offline') this.emitOffline(t.entry);
      else this.emitLive(t.entry, mapped);
    }
    const live = mapped.entries.length;
    return { status: 'ran', live, transitions: transitions.length };
  }

  /** Null = a Helix batch failed after its retries (previous key kept). */
  private async fetchMapped(): Promise<MappedLiveSet | null> {
    const rows = await loadTwitchLinkRows(this.db);
    const ids = rows.flatMap((r) => (r.twitchUserId ? [r.twitchUserId] : []));
    const logins = rows.flatMap((r) => (r.twitchUserId ? [] : [r.handle]));
    try {
      const streams =
        rows.length === 0
          ? []
          : await fetchLiveStreams(ids, logins, this.tokens);
      return mapStreamsToEntries(rows, streams);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Twitch live poll failed, keeping last set: ${msg}`);
      return null;
    }
  }

  /**
   * A verified channel was renamed on Twitch: follow it. Never fails the tick.
   * Only while the row still holds the Twitch account matched (ROK-2411): a
   * row re-verified or unlinked since the read is left alone.
   */
  private async applyRenames(renames: MappedLiveSet['renames']): Promise<void> {
    const l = schema.userStreamLinks;
    for (const { id, login, twitchUserId } of renames) {
      try {
        await this.db
          .update(l)
          .set({ handle: login, updatedAt: new Date() })
          .where(and(eq(l.id, id), eq(l.twitchUserId, twitchUserId)));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Twitch rename of link ${id} failed: ${msg}`);
      }
    }
  }

  private emitLive(entry: TwitchLiveSetEntry, mapped: MappedLiveSet): void {
    const meta = mapped.meta.get(entry.userId);
    const payload: TwitchWentLiveEvent = {
      ...entry,
      title: meta?.title ?? '',
      gameName: meta?.gameName ?? '',
      gameId: meta?.gameId ?? '',
      verified: meta?.verified ?? false,
    };
    this.safeEmit(TWITCH_STREAM_EVENTS.WENT_LIVE, payload);
  }

  private emitOffline(entry: TwitchWentOfflineEvent): void {
    const payload: TwitchWentOfflineEvent = {
      userId: entry.userId,
      twitchUserId: entry.twitchUserId,
      login: entry.login,
      displayName: entry.displayName,
      streamId: entry.streamId,
      startedAt: entry.startedAt,
    };
    this.safeEmit(TWITCH_STREAM_EVENTS.WENT_OFFLINE, payload);
  }

  /** Listeners own their errors; a sync throw must not break the tick. */
  private safeEmit(name: string, payload: object): void {
    try {
      this.events.emit(name, payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Listener of ${name} threw: ${msg}`);
    }
  }

  /** One atomic compare-and-delete: a lock that expired and was re-taken by another tick stays. */
  private async releaseLock(value: string): Promise<void> {
    try {
      await this.redis.eval(
        COMPARE_AND_DELETE_LUA,
        1,
        TWITCH_LIVE_LOCK_KEY,
        value,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Twitch live lock release failed: ${msg}`);
    }
  }
}
