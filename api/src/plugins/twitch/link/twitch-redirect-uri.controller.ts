/**
 * ROK-2415 — `GET /plugins/twitch/admin/redirect-uri`: the exact OAuth
 * redirect URL the verify hop sends to Twitch, shown copyable on the IGDB /
 * Twitch panel. Admin only; no PluginActiveGuard — it is setup info an admin
 * needs before (or without) activating the plugin.
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { TwitchRedirectUriResponseDto } from '@raid-ledger/contract';
import { AdminGuard } from '../../../auth/admin.guard';
import { TwitchLinkService } from './twitch-link.service';

@Controller('plugins/twitch/admin')
@UseGuards(AuthGuard('jwt'), AdminGuard)
export class TwitchRedirectUriController {
  constructor(private readonly link: TwitchLinkService) {}

  @Get('redirect-uri')
  async getRedirectUri(): Promise<TwitchRedirectUriResponseDto> {
    return { redirectUri: await this.link.redirectUri() };
  }
}
