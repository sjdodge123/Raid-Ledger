/**
 * Scheduling sub-module (ROK-965).
 * Handles schedule poll page, slot suggestions, voting, and event creation.
 */
import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DrizzleModule } from '../../drizzle/drizzle.module';
import { EventsModule } from '../../events/events.module';
import { DiscordBotModule } from '../../discord-bot/discord-bot.module';
import { SettingsModule } from '../../settings/settings.module';
import { NotificationModule } from '../../notifications/notification.module';
import { CronJobModule } from '../../cron-jobs/cron-job.module';
import { LineupsModule } from '../lineups.module';
import { GuildsCoreModule } from '../../guilds/guilds-core.module';
import { SchedulingController } from './scheduling.controller';
import { SchedulingBannerController } from './scheduling-banner.controller';
import { SchedulingService } from './scheduling.service';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';
import { SchedulingRemindService } from './scheduling-remind.service';
import { SchedulingRallyService } from './scheduling-rally.service';
import { SchedulingMembersService } from './scheduling-members.service';
import { SchedulingPollNudgeService } from './scheduling-poll-nudge.service';
import {
  SCHEDULING_POLL_EMBED_QUEUE,
  SchedulingPollEmbedQueueService,
} from './scheduling-poll-embed.queue';
import { SchedulingPollEmbedProcessor } from './scheduling-poll-embed.processor';
import { SchedulingPollExpiryService } from './scheduling-poll-expiry.service';
import { SchedulingUnanimousService } from './scheduling-unanimous.service';
import { SchedulingLockInRecoveryService } from './scheduling-lockin-recovery.service';
import { SchedulingLockInRecoveryController } from './scheduling-lockin-recovery.controller';
import { SchedulingPollEventCancelListener } from './scheduling-poll-event-cancel.listener';
import { SchedulingPollCancelService } from './scheduling-poll-cancel.service';

@Module({
  imports: [
    DrizzleModule,
    EventsModule,
    DiscordBotModule,
    SettingsModule,
    NotificationModule,
    // Supplies CronJobService for the recurring poll-nudge cron.
    CronJobModule,
    forwardRef(() => LineupsModule),
    // ROK-2212: GuildAccessService — kind-aware hub membership (voter flags).
    forwardRef(() => GuildsCoreModule),
    // ROK-1549: debounced, retried poll-card re-render.
    BullModule.registerQueue({ name: SCHEDULING_POLL_EMBED_QUEUE }),
  ],
  controllers: [
    SchedulingController,
    SchedulingBannerController,
    // ROK-2033: admin "reopen a stalled lock-in" (POST /scheduling-polls/...).
    SchedulingLockInRecoveryController,
  ],
  providers: [
    SchedulingService,
    SchedulingPollEmbedService,
    SchedulingRemindService,
    // ROK-1618: the organiser "Rally the non-responders" nudge.
    SchedulingRallyService,
    SchedulingMembersService,
    SchedulingPollNudgeService,
    SchedulingPollEmbedQueueService,
    SchedulingPollEmbedProcessor,
    // ROK-1604: warn the creator before an unlocked poll expires.
    SchedulingPollExpiryService,
    // ROK-1632 AC3: DM the creator when one time has everyone's yes.
    SchedulingUnanimousService,
    // ROK-2033: reopen polls whose lock-in claim never linked an event.
    SchedulingLockInRecoveryService,
    // Cancelling a poll (operator, or its event was cancelled) and releasing
    // a reschedule poll's event — one path for both.
    SchedulingPollCancelService,
    // ROK-2418: re-render a locked-in poll's card when its event is cancelled.
    SchedulingPollEventCancelListener,
  ],
  // ROK-1604: SchedulingPollExpiryService is exported for the DEMO_MODE
  // run-now hook in AdminModule's DemoTestStandalonePollController.
  exports: [
    SchedulingService,
    SchedulingPollEmbedService,
    SchedulingPollExpiryService,
  ],
})
export class SchedulingModule {}
