/**
 * ROK-2460 §2a — the device owner's LedgerLink inbox: the hub MOTDs the game
 * does not show yet, for `wow_guild` hubs the owner is a member of AND can
 * edit (D5: staff too get only hubs they are members of). Plugin `blizzard`
 * inactive → the empty inbox (D6, checked here, not by `PluginActiveGuard`,
 * so the Companion's outcomes stay 200 / 401 / transient). Writes nothing.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  LEDGERLINK_INBOX_EMPTY,
  LedgerlinkInboxSchema,
  type LedgerlinkInbox,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { GuildAccessService } from '../../../guilds/guild-access.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { Db } from '../guilds/guild-ingame-text.queries';
import { WOW_COMMON_MANIFEST } from '../manifest';
import {
  selectInboxEntries,
  type InboxSelection,
} from './ledgerlink-inbox.helpers';
import { findInboxCandidates, findUserRole } from './ledgerlink-inbox.queries';

/** A fresh object each time: the shared constant is never handed out. */
const emptyInbox = (): LedgerlinkInbox => ({
  ...LEDGERLINK_INBOX_EMPTY,
  guilds: [],
});

@Injectable()
export class LedgerlinkInboxService {
  private readonly logger = new Logger(LedgerlinkInboxService.name);

  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly access: GuildAccessService,
    private readonly registry: PluginRegistryService,
  ) {}

  /** The `LedgerlinkInboxSchema`-parsed answer for the device's owner. */
  async build(userId: number): Promise<LedgerlinkInbox> {
    if (!this.registry.isActive(WOW_COMMON_MANIFEST.id)) {
      return emptyInbox();
    }
    const editable = await this.editableMemberHubIds(userId);
    if (editable.length === 0) return emptyInbox();
    const rows = await findInboxCandidates(this.db, editable);
    const selection = selectInboxEntries(rows);
    this.logDrops(userId, selection);
    return LedgerlinkInboxSchema.parse({
      inboxVersion: LEDGERLINK_INBOX_EMPTY.inboxVersion,
      guilds: selection.guilds,
    });
  }

  /** D5: member hubs first (staff included), then `canEdit` over those. */
  private async editableMemberHubIds(userId: number): Promise<number[]> {
    const role = await findUserRole(this.db, userId);
    if (role === null) return [];
    const memberIds = await this.access.memberHubIds(userId);
    if (memberIds.length === 0) return [];
    const editable = await this.access.editableIdsOfKind(
      { id: userId, role },
      'wow_guild',
      memberIds,
    );
    return memberIds.filter((id) => editable.has(id));
  }

  private logDrops(userId: number, selection: InboxSelection): void {
    for (const drop of selection.invalid) {
      this.logger.warn(
        `ledgerlink inbox: hub ${drop.hubGuildId} dropped for user ${userId}, invalid at ${drop.paths.join(', ')}`,
      );
    }
    if (selection.capped.length > 0) {
      this.logger.log(
        `ledgerlink inbox: ${selection.capped.length} hub(s) over the cap left out for user ${userId}: ${selection.capped.join(', ')}`,
      );
    }
  }
}
