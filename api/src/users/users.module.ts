import { Module, forwardRef } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { BullModule } from '@nestjs/bullmq';
import { CALENDAR_READ_QUEUE } from '../calendar-sync/calendar-sync.constants';
import * as multer from 'multer';
import { UsersService } from './users.service';
import { SigninMethodsService } from './signin-methods.service';
import { UsersSigninMethodsController } from './users-signin-methods.controller';
import { UsersModerationService } from './users-moderation.service';
import { AvatarService } from './avatar.service';
import { PreferencesService } from './preferences.service';
import { GameTimeService } from './game-time.service';
import { GuildReconciliationService } from './guild-reconciliation.service';
import { UsersController } from './users.controller';
import { UsersMeController } from './users-me.controller';
import { UsersMeGameTimeController } from './users-me-game-time.controller';
import { ConnectionSpeedController } from './connection-speed.controller';
import { ConnectionSpeedService } from './connection-speed.service';
import { UsersManagementController } from './users-management.controller';
import { UsersModerationController } from './users-moderation.controller';
import { CharactersModule } from '../characters/characters.module';
import { EventsModule } from '../events/events.module';
import { DiscordBotModule } from '../discord-bot/discord-bot.module';
import { NotificationModule } from '../notifications/notification.module';
import { CronJobModule } from '../cron-jobs/cron-job.module';
import { DiscordAvatarModule } from './discord-avatar/discord-avatar.module';

@Module({
  imports: [
    // ROK-2420 S1: signed Discord avatar proxy (`/discord-avatars/...`).
    DiscordAvatarModule,
    forwardRef(() => CharactersModule),
    EventsModule,
    forwardRef(() => DiscordBotModule),
    forwardRef(() => NotificationModule),
    CronJobModule,
    MulterModule.register({ storage: multer.memoryStorage() }),
    // ROK-1593: Ignore enqueues an away-day derive (processor lives in
    // CalendarSyncModule, which imports this module).
    BullModule.registerQueue({ name: CALENDAR_READ_QUEUE }),
  ],
  controllers: [
    UsersMeController,
    UsersSigninMethodsController,
    UsersMeGameTimeController,
    ConnectionSpeedController,
    UsersManagementController,
    UsersModerationController,
    UsersController,
  ],
  providers: [
    UsersService,
    SigninMethodsService,
    ConnectionSpeedService,
    UsersModerationService,
    AvatarService,
    PreferencesService,
    GameTimeService,
    GuildReconciliationService,
  ],
  exports: [
    UsersService,
    SigninMethodsService,
    AvatarService,
    PreferencesService,
    GameTimeService,
  ],
})
export class UsersModule {}
