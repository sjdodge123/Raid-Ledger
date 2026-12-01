/**
 * ROK-2390 — the core `@event` roster ping. Imports neither the event
 * discussion nor the hub-forum Discord module (no DI cycle): the web reply
 * path calls the service, the Discord listener subscribes to its event.
 */
import { Module, forwardRef } from '@nestjs/common';
import { DrizzleModule } from '../../../drizzle/drizzle.module';
import { NotificationModule } from '../../../notifications/notification.module';
import { EventRosterPingService } from './roster-ping.service';

@Module({
  // forwardRef: NotificationModule → GuildsCoreModule → this module.
  imports: [DrizzleModule, forwardRef(() => NotificationModule)],
  providers: [EventRosterPingService],
  exports: [EventRosterPingService],
})
export class RosterPingModule {}
