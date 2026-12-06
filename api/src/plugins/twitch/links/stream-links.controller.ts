/**
 * ROK-2410 — a player's streaming links (Twitch, YouTube, Kick). Signed-in
 * only. Deliberately NOT behind `PluginActiveGuard`: links stay readable,
 * editable and removable while the `twitch` plugin is off (spec L3, AC4/AC5);
 * only live status switches off with the plugin.
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { StreamLinkDto, StreamLinksResponse } from '@raid-ledger/contract';
import { assertNotImpersonating } from '../../../auth/impersonation-guard.helpers';
import type { AuthenticatedRequest } from '../../../auth/types';
import { RateLimit } from '../../../throttler/rate-limit.decorator';
import { findVisibleUserOr404 } from '../../../users/user-visibility.helpers';
import { UsersService } from '../../../users/users.service';
import {
  StreamLinksService,
  parseHandle,
  parsePlatform,
} from './stream-links.service';

@Controller('plugins/twitch/stream-links')
@UseGuards(AuthGuard('jwt'))
export class StreamLinksController {
  constructor(
    private readonly links: StreamLinksService,
    private readonly users: UsersService,
  ) {}

  /** GET /plugins/twitch/stream-links/me — the caller's own links. */
  @Get('me')
  async mine(
    @Request() req: AuthenticatedRequest,
  ): Promise<StreamLinksResponse> {
    return this.links.list(req.user.id);
  }

  /** GET /plugins/twitch/stream-links/users/:userId — same visibility as the profile. */
  @Get('users/:userId')
  async forUser(
    @Request() req: AuthenticatedRequest,
    @Param('userId', ParseIntPipe) userId: number,
  ): Promise<StreamLinksResponse> {
    await findVisibleUserOr404(this.users, userId, req.user);
    return this.links.list(userId);
  }

  /** PUT /plugins/twitch/stream-links/me/:platform — add or change a link. */
  @Put('me/:platform')
  @RateLimit('search')
  async upsert(
    @Request() req: AuthenticatedRequest,
    @Param('platform') platformParam: string,
    @Body() body: unknown,
  ): Promise<StreamLinkDto> {
    const platform = parsePlatform(platformParam);
    const handle = parseHandle(platform, body);
    return this.links.upsert(req.user.id, platform, handle);
  }

  /**
   * DELETE /plugins/twitch/stream-links/me/twitch/verification — Unlink
   * (ROK-2411 D5/D6): keeps the handle, clears the verification and the
   * announce opt-in. 204 even with no row; runs with the plugin off; refused
   * while impersonating, like every sign-in method change.
   */
  @Delete('me/twitch/verification')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit('search')
  async unverifyTwitch(@Request() req: AuthenticatedRequest): Promise<void> {
    assertNotImpersonating(req.user);
    await this.links.unverifyTwitch(req.user.id);
  }

  /**
   * DELETE /plugins/twitch/stream-links/me/:platform — 204 even with no row.
   * While impersonating, a verified Twitch row is refused (403, ROK-2411).
   */
  @Delete('me/:platform')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit('search')
  async remove(
    @Request() req: AuthenticatedRequest,
    @Param('platform') platformParam: string,
  ): Promise<void> {
    const platform = parsePlatform(platformParam);
    if (req.user.impersonatedBy) {
      await this.links.removeWhileImpersonating(req.user.id, platform);
      return;
    }
    await this.links.remove(req.user.id, platform);
  }
}
