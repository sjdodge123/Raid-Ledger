import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import { DemoModeGuard } from '../../../admin/demo-mode.guard';
import { AdminGuard } from '../../../auth/admin.guard';
import {
  TWITCH_STREAM_EVENTS,
  type TwitchWentLiveEvent,
} from '../live/twitch-live.types';

const WentLiveFixtureSchema = z
  .object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().min(1).max(32),
    login: z.string().min(1).max(64),
    displayName: z.string().min(1).max(64),
    streamId: z.string().min(1).max(64),
    startedAt: z.string().min(1).max(64),
    title: z.string().max(1000),
    gameName: z.string().max(1000),
  })
  .strict();

/**
 * ROK-2412 — DEMO_MODE fixture: emits the same `twitch.stream.went-live`
 * event the live poll emits and answers once the listener finished
 * (`emitAsync`). It writes no live set, does not activate the plugin and
 * bypasses no eligibility check: the announcer re-reads the link from the DB.
 */
@Controller('admin/test')
@SkipThrottle()
@UseGuards(AuthGuard('jwt'), AdminGuard, DemoModeGuard)
export class StreamAnnounceDemoController {
  constructor(private readonly events: EventEmitter2) {}

  @Post('twitch/went-live')
  @HttpCode(HttpStatus.OK)
  async wentLive(@Body() body: unknown): Promise<{ emitted: true }> {
    const parsed = WentLiveFixtureSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'Expected { userId, twitchUserId, login, displayName, streamId, startedAt, title, gameName }',
      );
    }
    const event: TwitchWentLiveEvent = { ...parsed.data, verified: true };
    await this.events.emitAsync(TWITCH_STREAM_EVENTS.WENT_LIVE, event);
    return { emitted: true };
  }
}
