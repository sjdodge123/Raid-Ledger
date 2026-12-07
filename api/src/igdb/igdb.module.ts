import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { IgdbService } from './igdb.service';
import { IgdbController } from './igdb.controller';
import { IgdbPricingController } from './igdb-pricing.controller';
import { GamesRegistryController } from './games-registry.controller';
import { GameNotificationMuteController } from './game-notification-mute.controller';
import { IgdbSyncProcessor } from './igdb-sync.processor';
import { IGDB_SYNC_QUEUE } from './igdb-sync.constants';
import { DrizzleModule } from '../drizzle/drizzle.module';
import { RedisModule } from '../redis/redis.module';
import { SettingsModule } from '../settings/settings.module';
import { CronJobModule } from '../cron-jobs/cron-job.module';
import { ItadModule } from '../itad/itad.module';
import { GameTasteModule } from '../game-taste/game-taste.module';

@Module({
  imports: [
    ConfigModule,
    DrizzleModule,
    RedisModule,
    SettingsModule,
    BullModule.registerQueue({ name: IGDB_SYNC_QUEUE }),
    CronJobModule,
    ItadModule,
    GameTasteModule,
  ],
  // ROK-1407: the registry controller is registered FIRST so the literal
  // `GET /games/configured` path is matched ahead of IgdbController's `:id`
  // route family. ROK-2398: the signed-in-only pricing/streams routes sit
  // ahead of it too, so `pricing/batch` never reaches a `:id` handler.
  controllers: [
    GamesRegistryController,
    IgdbPricingController,
    IgdbController,
    GameNotificationMuteController,
  ],
  providers: [IgdbService, IgdbSyncProcessor],
  exports: [IgdbService],
})
export class IgdbModule {}
