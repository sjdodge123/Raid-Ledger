import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { TwitchLiveResponse } from '@raid-ledger/contract';
import { TwitchLiveReadService } from './twitch-live-read.service';

/**
 * ROK-2410 — `GET /plugins/twitch/live`, signed-in only (401 signed out).
 * Deliberately NOT behind `PluginActiveGuard`: with the plugin off the route
 * answers 200 `{ enabled:false, data:[] }` so an open page does not error when
 * an admin deactivates mid-session (`TwitchLiveReadService` checks isActive).
 */
@Controller('plugins/twitch')
@UseGuards(AuthGuard('jwt'))
export class TwitchLiveController {
  constructor(private readonly live: TwitchLiveReadService) {}

  @Get('live')
  getLive(): Promise<TwitchLiveResponse> {
    return this.live.read();
  }
}
