/**
 * ROK-2458 (D1 revised, D7, D8) — the "Follow this week's events" settings in
 * the hub text PUT and the editor-only `motdEvents` DTO block. Called by
 * `GuildIngameTextService` inside its locked transaction; the logic lives
 * here so that service stays thin.
 */
import { Inject, Injectable } from '@nestjs/common';
import type {
  GuildIngameText,
  PutGuildIngameText,
} from '@raid-ledger/contract';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import * as schema from '../../../drizzle/schema';
import {
  gameFieldOf,
  type GameTextRow,
} from './guild-ingame-game-text.helpers';
import type { IngameTextRow } from './guild-ingame-text.helpers';
import type { Db, Tx } from './guild-ingame-text.queries';
import { timeZoneLabel } from './guild-motd-compose.helpers';
import { GuildMotdEventsService } from './guild-motd-events.service';
import {
  checkMotdSave,
  motdFollowsEventsConflict,
  motdSaveError,
  motdSettingsColumns,
  withMotdEvents,
  type MotdSettingsColumns,
} from './guild-motd-settings.helpers';
import { motdSyncState } from './guild-motd-sync-state.helpers';

type WriteOutcome = 'ok' | 'conflict';

@Injectable()
export class GuildMotdSettingsService {
  constructor(
    @Inject(DrizzleAsyncProvider) private readonly db: Db,
    private readonly motdEvents: GuildMotdEventsService,
  ) {}

  /**
   * One save under the caller's lock: refuse a manual MOTD change while
   * following events (400/409), write the text fields (`writeText`), then —
   * only when that was not a conflict — save the settings and, with the
   * switch on, recompose in the same transaction (D8). Off changes no text.
   */
  async saveWith(
    tx: Tx,
    guildId: number,
    storedMotd: string | null,
    input: PutGuildIngameText,
    writeText: () => Promise<WriteOutcome>,
  ): Promise<WriteOutcome> {
    const settings = await this.motdEvents.loadSettings(tx, guildId);
    const gate = checkMotdSave(settings?.enabled ?? false, storedMotd, input);
    const error = motdSaveError(gate);
    if (error) throw error;
    const outcome = await writeText();
    const block = input.motdEvents;
    if (outcome !== 'ok' || block === undefined) return outcome;
    await upsertMotdSettings(tx, guildId, motdSettingsColumns(block));
    if (block.enabled) await this.motdEvents.recomposeIn(tx, guildId);
    return outcome;
  }

  /** D7 — Adopt on `motd` is a 409 while the stored switch is on. */
  async assertAdoptAllowed(tx: Tx, guildId: number): Promise<void> {
    const settings = await this.motdEvents.loadSettings(tx, guildId);
    if (settings?.enabled) throw motdFollowsEventsConflict();
  }

  /** The editor DTO + `motdEvents`; unchanged for a non-`wow_guild`. */
  async decorate(
    dto: GuildIngameText,
    row: IngameTextRow | null,
    gameRow: GameTextRow | null,
    now: Date = new Date(),
  ): Promise<GuildIngameText> {
    const settings = await this.motdEvents.loadSettings(this.db, dto.guildId);
    if (settings === null) return dto;
    // Switch on or off: the dialog shows the preview before it is turned on.
    const preview = await this.motdEvents.previewWith(
      dto.guildId,
      settings,
      now,
    );
    const state = motdSyncState({
      followsEvents: settings.enabled,
      hubText: row?.motd ?? null,
      hubUpdatedAt: row?.motdUpdatedAt ?? null,
      report: gameFieldOf(gameRow, 'motd'),
    });
    const { defaultTimezone, ...shown } = settings;
    const block = {
      ...shown,
      timezoneAbbr: timeZoneLabel(settings.effectiveTimezone, now),
      defaultTimezoneAbbr: timeZoneLabel(defaultTimezone, now),
      preview,
    };
    return withMotdEvents(dto, block, state);
  }
}

/** Upsert the settings columns (creates the profile row when missing). */
async function upsertMotdSettings(
  tx: Tx,
  guildId: number,
  columns: MotdSettingsColumns,
): Promise<void> {
  await tx
    .insert(schema.guildProfiles)
    .values({ guildId, ...columns })
    .onConflictDoUpdate({ target: schema.guildProfiles.guildId, set: columns });
}
