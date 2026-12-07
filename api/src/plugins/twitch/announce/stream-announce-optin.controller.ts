/**
 * ROK-2412 — `PUT /plugins/twitch/stream-links/me/twitch/announce`: the
 * caller's go-live announcement opt-in. Behind the twitch plugin (403 while
 * it is off). 404 `TWITCH_LINK_NOT_FOUND` with no Twitch link; 409
 * `TWITCH_LINK_NOT_VERIFIED` when turning it on for an unverified link, and
 * also when the link changes mid-call (unlinked or re-verified between the
 * check and the write), so a stale "on" never lands.
 * Answers the link as `StreamLinkDto`.
 */
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Inject,
  NotFoundException,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  TWITCH_LINK_NOT_FOUND,
  UpdateTwitchAnnounceOptInSchema,
  type StreamLinkDto,
} from '@raid-ledger/contract';
import type { AuthenticatedRequest } from '../../../auth/types';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import type * as schema from '../../../drizzle/schema';
import { RateLimit } from '../../../throttler/rate-limit.decorator';
import {
  PluginActiveGuard,
  RequirePlugin,
} from '../../plugin-host/plugin-active.guard';
import { toStreamLinkDto } from '../links/stream-links.helpers';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import { setTwitchAnnounceOptIn } from './stream-announce-optin.helpers';

const REFUSAL_MESSAGES = {
  TWITCH_LINK_NOT_FOUND: 'Add your Twitch channel first',
  TWITCH_LINK_NOT_VERIFIED:
    'Verify your Twitch channel before turning on go-live announcements',
} as const;

@Controller('plugins/twitch/stream-links')
@UseGuards(AuthGuard('jwt'), PluginActiveGuard)
@RequirePlugin(TWITCH_PLUGIN_ID)
export class StreamAnnounceOptInController {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  @Put('me/twitch/announce')
  @RateLimit('search')
  async setOptIn(
    @Request() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<StreamLinkDto> {
    const parsed = UpdateTwitchAnnounceOptInSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('announceOptIn must be true or false');
    }
    const result = await setTwitchAnnounceOptIn(
      this.db,
      req.user.id,
      parsed.data.announceOptIn,
    );
    if (typeof result !== 'string') return toStreamLinkDto(result);
    const payload = { code: result, message: REFUSAL_MESSAGES[result] };
    throw result === TWITCH_LINK_NOT_FOUND
      ? new NotFoundException(payload)
      : new ConflictException(payload);
  }
}
