import { Module } from '@nestjs/common';
import { CompanionDevicesModule } from '../../../companion/devices/companion-devices.module';
import { GuildsCoreModule } from '../../../guilds/guilds-core.module';
import { LedgerlinkInboxController } from './ledgerlink-inbox.controller';
import { LedgerlinkInboxService } from './ledgerlink-inbox.service';

/**
 * ROK-2460 — the `blizzard` plugin's LedgerLink inbox route. Its own small
 * module so `WowCommonModule` stays under the line limit; it imports
 * `CompanionDevicesModule` for `CompanionDeviceGuard` (no cycle: that module
 * imports only settings + cron) and `GuildsCoreModule` for edit rights.
 */
@Module({
  imports: [CompanionDevicesModule, GuildsCoreModule],
  controllers: [LedgerlinkInboxController],
  providers: [LedgerlinkInboxService],
})
export class LedgerlinkInboxModule {}
