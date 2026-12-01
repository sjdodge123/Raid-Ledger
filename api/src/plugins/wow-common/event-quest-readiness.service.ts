import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { EventQuestReadinessDto } from '@raid-ledger/contract';
import * as schema from '../../drizzle/schema';
import { DrizzleAsyncProvider } from '../../drizzle/drizzle.module';
import { OwnerDiscordNamesService } from '../../discord-bot/member-names/owner-discord-names.service';
import { SettingsService } from '../../settings/settings.service';
import {
  GuildAccessService,
  type GuildActor,
} from '../../guilds/guild-access.service';
import { loadEventQuestSet } from './event-forever-progress.query';
import type { QuestOverlayDeps } from './dungeon-quests.overlay';
import { buildQuestReadiness } from './event-quest-readiness.helpers';
import {
  loadEventManualRows,
  loadReadinessEvent,
  loadReadinessRoster,
} from './event-quest-readiness.query';
import { assertCanReadEvent } from './event-readiness.access';
import { loadForeverQuestSources } from './forever-quest-source.query';
import { WOW_FOREVER_GAME_SLUG } from './wow-forever-identity.helpers';

/**
 * ROK-1911 (H9 of ROK-1905) — `GET plugins/wow-classic/events/:eventId/
 * quest-readiness`: every active signup's state on the event's dungeon quests.
 * 404 when the event is missing; 403 unless staff, a member of the event's
 * guild, or an active signup; then 404 for a non-Forever event (D7 — Classic
 * events have no readiness view and their quest routes are untouched).
 */
@Injectable()
export class EventQuestReadinessService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly access: GuildAccessService,
    private readonly settings: SettingsService,
    private readonly ownerNames: OwnerDiscordNamesService,
  ) {}

  /** The DB plus the quest-import switch the known-quest overlay reads. */
  private get questDeps(): QuestOverlayDeps {
    return { db: this.db, settings: this.settings };
  }

  /** The readiness matrix; every read is batched (no per-signup query). */
  async readiness(
    actor: GuildActor,
    eventId: number,
  ): Promise<EventQuestReadinessDto> {
    const event = await loadReadinessEvent(this.db, eventId);
    if (!event) throw new NotFoundException('Event not found');
    const member = await assertCanReadEvent(
      this.db,
      this.access,
      actor,
      eventId,
      event,
    );
    if (event.slug !== WOW_FOREVER_GAME_SLUG) {
      throw new NotFoundException('Quest readiness is for Forever events only');
    }
    const [quests, signups, manual] = await Promise.all([
      loadEventQuestSet(this.questDeps, event.contentInstances),
      loadReadinessRoster(this.db, eventId),
      loadEventManualRows(this.db, eventId),
    ]);
    const charIds = signups.flatMap((s) => s.characterId ?? []);
    const snapshots = await loadForeverQuestSources(this.db, charIds);
    const dto = buildQuestReadiness({ quests, signups, snapshots, manual });
    // ROK-2387: names for staff / event-guild members only, never signup-only.
    if (!member) return dto;
    return { ...dto, ...(await this.ownerNames.byCharacterRows(signups)) };
  }
}
