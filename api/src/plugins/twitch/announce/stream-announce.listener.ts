/**
 * ROK-2412 — `twitch.stream.went-live` → `StreamAnnounceService`; ROK-2462:
 * `twitch.stream.went-offline` turns the card into its ENDED half. The poll
 * emits synchronously and never awaits an async listener, so this handler
 * catches everything and never throws. The DEMO fixture's `emitAsync` awaits
 * the returned promise. A `twitch` behaviour (`stream-announcer`).
 */
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  TWITCH_STREAM_EVENTS,
  type TwitchWentLiveEvent,
  type TwitchWentOfflineEvent,
} from '../live/twitch-live.types';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { StreamAnnounceService } from './stream-announce.service';

@Injectable()
export class StreamAnnounceListener {
  private readonly logger = new Logger(StreamAnnounceListener.name);
  /** Hub behaviour — read by the ownership guard's listener scan. */
  readonly hubBehaviour = 'stream-announcer';
  readonly hubBehaviourKind = 'ingest-source';
  readonly ownerPluginId = TWITCH_PLUGIN_ID;

  constructor(
    private readonly registry: PluginRegistryService,
    private readonly announcer: StreamAnnounceService,
  ) {}

  @OnEvent(TWITCH_STREAM_EVENTS.WENT_LIVE)
  async handleWentLive(event: TwitchWentLiveEvent): Promise<void> {
    try {
      if (!this.registry.isActive(TWITCH_PLUGIN_ID)) return;
      await this.announcer.announce(event);
    } catch (err: unknown) {
      this.logger.warn(
        `stream announce for user ${event.userId} failed: ${String(err)}`,
      );
    }
  }

  @OnEvent(TWITCH_STREAM_EVENTS.WENT_OFFLINE)
  async handleWentOffline(event: TwitchWentOfflineEvent): Promise<void> {
    try {
      if (!this.registry.isActive(TWITCH_PLUGIN_ID)) return;
      await this.announcer.ended(event);
    } catch (err: unknown) {
      this.logger.warn(
        `stream ended edit for user ${event.userId} failed: ${String(err)}`,
      );
    }
  }
}
