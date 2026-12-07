/**
 * ROK-2415 — `GET /admin/settings/igdb/twitch-redirect-uri`: the exact OAuth
 * redirect URL the Twitch verify hop sends to Twitch, shown copyable on the
 * IGDB / Twitch panel. Core admin setup info, not a plugin route: the admin
 * needs it to register the Twitch app at all (the same app is the core IGDB
 * credential), so it answers whether or not the twitch plugin is active.
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { TwitchRedirectUriResponseDto } from '@raid-ledger/contract';
import { AdminGuard } from '../auth/admin.guard';
import { SettingsService } from '../settings/settings.service';
import { resolveTwitchLinkRedirectUri } from '../settings/twitch-redirect-uri.helpers';

@Controller('admin/settings/igdb')
@UseGuards(AuthGuard('jwt'), AdminGuard)
export class TwitchRedirectUriController {
  constructor(private readonly settings: SettingsService) {}

  @Get('twitch-redirect-uri')
  async getTwitchRedirectUri(): Promise<TwitchRedirectUriResponseDto> {
    return { redirectUri: await resolveTwitchLinkRedirectUri(this.settings) };
  }
}
