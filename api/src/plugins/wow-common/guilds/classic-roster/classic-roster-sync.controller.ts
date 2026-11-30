import {
  Controller,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { GuildBlizzardRosterSyncResult } from '@raid-ledger/contract';
import { GuildEditorOrTopRankGuard } from '../../../../guilds/guild-editor-or-top-rank.guard';
import { HubVisibleGuard } from '../../../../guilds/hub-visible.guard';
import {
  PluginActiveGuard,
  RequirePlugin,
} from '../../../plugin-host/plugin-active.guard';
import { WOW_COMMON_MANIFEST } from '../../manifest';
import { ClassicRosterSyncJob } from './classic-roster-sync.job';

/**
 * ROK-2266 D12 — "Sync now" for a realmed Classic guild's Blizzard roster.
 * Same guards as the Forever `…/blizzard-roster/sync` (ruling 6): editors +
 * the rank-0 GM. 403 switch off, 404 not a Classic hub (a Forever hub id
 * included), 409 running / superseded, 422 guild-id mismatch, 502 upstream
 * failure, 503 rate limited or keys missing.
 */
@Controller('plugins/wow/guilds/:id/classic-roster')
@UseGuards(PluginActiveGuard)
@RequirePlugin(WOW_COMMON_MANIFEST.id)
export class ClassicRosterSyncController {
  constructor(private readonly job: ClassicRosterSyncJob) {}

  /** Run the Classic Blizzard roster sync for this guild now. */
  @Post('sync')
  @HttpCode(200)
  @UseGuards(AuthGuard('jwt'), HubVisibleGuard, GuildEditorOrTopRankGuard)
  sync(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<GuildBlizzardRosterSyncResult> {
    return this.job.syncNow(id);
  }
}
