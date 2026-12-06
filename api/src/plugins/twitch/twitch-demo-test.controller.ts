import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import { z } from 'zod';
import { DemoModeGuard } from '../../admin/demo-mode.guard';
import { AdminGuard } from '../../auth/admin.guard';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import type * as schema from '../../drizzle/schema';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { writeLiveFixture } from './live/twitch-live-fixture.helpers';
import { TWITCH_PLUGIN_ID } from './twitch.constants';
import {
  TwitchVerifiedLinkFixtureSchema,
  writeVerifiedLinkFixture,
  type TwitchVerifiedLinkFixtureResult,
} from './twitch-verified-link-fixture.helpers';

const TwitchLiveFixtureSchema = z
  .object({
    userId: z.number().int().positive(),
    live: z.boolean(),
    login: z
      .string()
      .regex(/^[A-Za-z0-9_]{1,25}$/)
      .optional(),
  })
  .strict();

export interface TwitchLiveFixtureResult {
  userId: number;
  live: boolean;
  login: string;
}

/**
 * ROK-2410 — DEMO_MODE fixture for the Playwright badge test and fleet test
 * plans. Puts a user in (or takes them out of) `twitch:live:fixture`, which
 * the live route merges only in DEMO_MODE, and ensures the plugin is
 * installed and active. Emits no went-live / went-offline events.
 * ROK-2411 adds `twitch/verified-link`, which marks a seeded user's Twitch
 * link verified without the OAuth round trip.
 */
@Controller('admin/test')
@SkipThrottle()
@UseGuards(AuthGuard('jwt'), AdminGuard, DemoModeGuard)
export class TwitchDemoTestController {
  constructor(
    private readonly registry: PluginRegistryService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  @Post('twitch/live')
  @HttpCode(HttpStatus.OK)
  async setLive(@Body() body: unknown): Promise<TwitchLiveFixtureResult> {
    const parsed = TwitchLiveFixtureSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'Expected { userId: number, live: boolean, login?: string }',
      );
    }
    const { userId, live } = parsed.data;
    const login = (parsed.data.login ?? `demo_user_${userId}`).toLowerCase();
    await this.registry.ensureInstalled(TWITCH_PLUGIN_ID);
    await this.registry.activate(TWITCH_PLUGIN_ID);
    await writeLiveFixture(this.redis, { userId, login }, live);
    return { userId, live, login };
  }

  /** POST /admin/test/twitch/verified-link — 400 / 404 / 409, else 200. */
  @Post('twitch/verified-link')
  @HttpCode(HttpStatus.OK)
  async setVerifiedLink(
    @Body() body: unknown,
  ): Promise<TwitchVerifiedLinkFixtureResult> {
    const parsed = TwitchVerifiedLinkFixtureSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'Expected { userId: number, twitchUserId: string, login: string, announceOptIn?: boolean }',
      );
    }
    await this.registry.ensureInstalled(TWITCH_PLUGIN_ID);
    await this.registry.activate(TWITCH_PLUGIN_ID);
    return writeVerifiedLinkFixture(this.db, parsed.data);
  }
}
