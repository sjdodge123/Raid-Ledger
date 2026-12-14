import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import type { LedgerlinkInbox } from '@raid-ledger/contract';
import { CompanionDeviceGuard } from '../../../companion/devices/companion-device.guard';
import type { AuthenticatedCompanionDeviceRequest } from '../../../companion/devices/companion-device-request';
import { LedgerlinkInboxService } from './ledgerlink-inbox.service';

/**
 * ROK-2460 — `GET /companion/v1/ledgerlink-inbox` (D3, D7). A device bearer
 * (`rlcd_`) only: a session JWT is a 401. The global throttler applies (no
 * `@SkipThrottle`). `Cache-Control: no-store`, no ETag: the body depends on
 * the caller and the Companion compares bytes itself. No `PluginActiveGuard`:
 * the service answers the empty inbox while `blizzard` is off (D6).
 */
@Controller('companion/v1/ledgerlink-inbox')
@UseGuards(CompanionDeviceGuard)
export class LedgerlinkInboxController {
  constructor(private readonly inbox: LedgerlinkInboxService) {}

  /** 200 with a `LedgerlinkInboxSchema`-parsed body. */
  @Get()
  @Header('Cache-Control', 'no-store')
  get(
    @Req() req: AuthenticatedCompanionDeviceRequest,
  ): Promise<LedgerlinkInbox> {
    return this.inbox.build(req.companionDevice.userId);
  }
}
