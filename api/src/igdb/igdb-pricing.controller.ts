import {
  Controller,
  Get,
  Logger,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type {
  GameStreamsResponseDto,
  ItadBatchPricingResponseDto,
  ItadGamePricingDto,
} from '@raid-ledger/contract';
import { IgdbService } from './igdb.service';
import { ItadPriceService } from '../itad/itad-price.service';
import { ITAD_PRICE_SYNC_QUEUE } from '../itad/itad-price-sync.constants';
import { RateLimit } from '../throttler/rate-limit.decorator';
import { redisSwr } from '../common/swr-cache';
import { handleBatchPricing } from './igdb-pricing-batch.handler';
import { fetchGamePricing } from './igdb-pricing.helpers';
import { fetchTwitchStreams } from './igdb-streams.helpers';
import { parseBatchIds } from './igdb-batch.util';

/**
 * Game pricing (ITAD) and live-stream (Twitch) routes, split out of
 * `IgdbController` (ROK-2398). Operator ruling: signed-in users only — each
 * call can reach ITAD/Twitch or enqueue a price-sync job, so an anonymous
 * caller gets a 401. Paths are unchanged under `/games`.
 */
@Controller('games')
@UseGuards(AuthGuard('jwt'))
export class IgdbPricingController {
  private readonly logger = new Logger(IgdbPricingController.name);
  constructor(
    private readonly igdbService: IgdbService,
    private readonly itadPriceService: ItadPriceService,
    @InjectQueue(ITAD_PRICE_SYNC_QUEUE)
    private readonly priceSyncQueue: Queue,
  ) {}

  /**
   * GET /games/pricing/batch?ids=1,2,3 -- Batch pricing (ROK-800).
   * Rate-limit review (ROK-807): 'search' tier (30 req/min) is adequate here.
   * parseBatchIds caps at 100 IDs, and each ID resolves via Redis-cached ITAD
   * lookups (SWR).
   */
  @RateLimit('search')
  @Get('pricing/batch')
  async batchPricing(
    @Query('ids') idsParam: string,
  ): Promise<ItadBatchPricingResponseDto> {
    return handleBatchPricing({
      db: this.igdbService.database,
      itadPriceService: this.itadPriceService,
      priceSyncQueue: this.priceSyncQueue,
      logger: this.logger,
      gameIds: parseBatchIds(idsParam),
    });
  }

  /** GET /games/:id/pricing -- ITAD price overview for a game (ROK-419). */
  @RateLimit('search')
  @Get(':id/pricing')
  async getGamePricing(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ data: ItadGamePricingDto | null }> {
    const data = await fetchGamePricing(
      this.igdbService.database,
      this.itadPriceService,
      id,
    );
    return { data };
  }

  /** GET /games/:id/streams -- Live Twitch streams for a game (SWR cached). */
  @Get(':id/streams')
  async getGameStreams(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<GameStreamsResponseDto> {
    const config = this.igdbService.config;
    const result = await redisSwr<GameStreamsResponseDto>({
      redis: this.igdbService.redisClient,
      key: `games:streams:${id}`,
      ttlSec: config.STREAMS_CACHE_TTL,
      fetcher: () =>
        fetchTwitchStreams(
          this.igdbService.database,
          id,
          () => this.igdbService['resolveCredentials'](),
          () => this.igdbService['getAccessToken'](),
        ),
    });
    return result ?? { streams: [], totalLive: 0 };
  }
}
