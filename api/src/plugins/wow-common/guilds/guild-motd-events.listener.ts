/**
 * ROK-2458 §2 — schedules MOTD recomposes on event and signup changes, with a
 * per-guild in-process debounce (30 s quiet, never later than 2 min after the
 * first trigger of a burst). Owned by `blizzard`: every handler and every
 * timer returns at once while the plugin is inactive.
 */
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  APP_EVENT_EVENTS,
  SIGNUP_CONFIRMATIONS_RESET,
  SIGNUP_EVENTS,
} from '../../../discord-bot/discord-bot.constants';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { WOW_COMMON_MANIFEST } from '../manifest';
import type { Db } from './guild-ingame-text.queries';
import {
  findEventGuildId,
  findMotdFollowingGuildIds,
} from './guild-motd-events.queries';
import { GuildMotdEventsService } from './guild-motd-events.service';

export const MOTD_RECOMPOSE_QUIET_MS = 30_000;
export const MOTD_RECOMPOSE_MAX_WAIT_MS = 120_000;

interface Pending {
  timer: ReturnType<typeof setTimeout>;
  firstAt: number;
}

const eventIdOf = (payload: unknown): number | null => {
  if (typeof payload !== 'object' || payload === null) return null;
  const id: unknown = Reflect.get(payload, 'eventId');
  return typeof id === 'number' ? id : null;
};

@Injectable()
export class GuildMotdEventsListener implements OnModuleDestroy {
  private readonly logger = new Logger(GuildMotdEventsListener.name);
  /** Hub behaviour — read by the ownership guard's listener scan. */
  readonly hubBehaviour = 'guild-motd-events';
  readonly ownerPluginId = WOW_COMMON_MANIFEST.id;
  private readonly pending = new Map<number, Pending>();
  /** Set on shutdown: a handler still awaiting its query must not re-arm. */
  private destroyed = false;

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly registry: PluginRegistryService,
    private readonly motd: GuildMotdEventsService,
  ) {}

  /** Every handler asks this itself (plugin-scope guard, ROK-2365). */
  private isActive(): boolean {
    return this.registry.isActive(WOW_COMMON_MANIFEST.id);
  }

  @OnEvent(APP_EVENT_EVENTS.CREATED)
  onCreated(): Promise<void> {
    return this.isActive() ? this.onLifecycle() : Promise.resolve();
  }
  @OnEvent(APP_EVENT_EVENTS.UPDATED)
  onUpdated(): Promise<void> {
    return this.isActive() ? this.onLifecycle() : Promise.resolve();
  }
  @OnEvent(APP_EVENT_EVENTS.CANCELLED)
  onCancelled(): Promise<void> {
    return this.isActive() ? this.onLifecycle() : Promise.resolve();
  }
  @OnEvent(APP_EVENT_EVENTS.DELETED)
  onDeleted(): Promise<void> {
    return this.isActive() ? this.onLifecycle() : Promise.resolve();
  }
  @OnEvent(APP_EVENT_EVENTS.RESCHEDULING)
  onRescheduling(): Promise<void> {
    return this.isActive() ? this.onLifecycle() : Promise.resolve();
  }
  @OnEvent(APP_EVENT_EVENTS.RESCHEDULE_CLEARED)
  onRescheduleCleared(): Promise<void> {
    return this.isActive() ? this.onLifecycle() : Promise.resolve();
  }

  @OnEvent(SIGNUP_EVENTS.CREATED)
  onSignupCreated(p: unknown): Promise<void> {
    return this.isActive() ? this.onSignup(p) : Promise.resolve();
  }
  @OnEvent(SIGNUP_EVENTS.UPDATED)
  onSignupUpdated(p: unknown): Promise<void> {
    return this.isActive() ? this.onSignup(p) : Promise.resolve();
  }
  @OnEvent(SIGNUP_EVENTS.DELETED)
  onSignupDeleted(p: unknown): Promise<void> {
    return this.isActive() ? this.onSignup(p) : Promise.resolve();
  }
  @OnEvent(SIGNUP_CONFIRMATIONS_RESET)
  onConfirmationsReset(p: unknown): Promise<void> {
    return this.isActive() ? this.onSignup(p) : Promise.resolve();
  }

  /** Any lifecycle change → every enabled guild (a retag A → B only reports B). */
  async onLifecycle(): Promise<void> {
    if (!this.isActive()) return;
    try {
      for (const id of await findMotdFollowingGuildIds(this.db))
        this.schedule(id);
    } catch (err) {
      this.logger.error('MOTD events: lifecycle scheduling failed', err);
    }
  }

  /** A signup change → the event's current guild, only when its switch is on. */
  async onSignup(payload: unknown): Promise<void> {
    if (!this.isActive()) return;
    const eventId = eventIdOf(payload);
    if (eventId === null) return;
    try {
      const guildId = await findEventGuildId(this.db, eventId);
      if (guildId === null) return;
      const enabled = await findMotdFollowingGuildIds(this.db);
      if (enabled.includes(guildId)) this.schedule(guildId);
    } catch (err) {
      this.logger.error('MOTD events: signup scheduling failed', err);
    }
  }

  /** Debounce: 30 s after the last trigger, at most 2 min after the first. */
  schedule(guildId: number): void {
    if (this.destroyed) return;
    const now = Date.now();
    const prev = this.pending.get(guildId);
    if (prev) clearTimeout(prev.timer);
    const firstAt = prev?.firstAt ?? now;
    const delay = Math.max(
      0,
      Math.min(
        MOTD_RECOMPOSE_QUIET_MS,
        firstAt + MOTD_RECOMPOSE_MAX_WAIT_MS - now,
      ),
    );
    const timer = setTimeout(() => void this.fire(guildId), delay);
    this.pending.set(guildId, { timer, firstAt });
  }

  private async fire(guildId: number): Promise<void> {
    this.pending.delete(guildId);
    if (!this.isActive()) return;
    try {
      await this.motd.recompose(guildId);
    } catch (err) {
      this.logger.error(
        `MOTD events: recompose failed for guild ${guildId}`,
        err,
      );
    }
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }
}
