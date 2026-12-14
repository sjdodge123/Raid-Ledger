/**
 * ROK-2458 (D1 revised, D7) — pure rules for the "Follow this week's events"
 * settings riding in the hub text PUT: the 400/409 gate on a manual MOTD
 * change, the settings columns, and the editor-only `motdEvents` DTO block.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  MOTD_EVENTS_DEFAULT_OPENER,
  MOTD_FOLLOWS_EVENTS,
  type GuildIngameText,
  type GuildMotdEvents,
  type PutGuildIngameText,
  type PutGuildMotdEvents,
} from '@raid-ledger/contract';
import { normaliseForStorage } from './guild-ingame-text.helpers';
import type { MotdSyncState } from './guild-motd-sync-state.helpers';

/** What a save may do with the MOTD given the switch. */
export type MotdSaveGate = 'ok' | 'enabled-with-motd' | 'follows-events';

/**
 * A changed `motd` (normalised text ≠ stored) is refused while following
 * events: 400 when the body itself turns the switch on (or keeps it on), 409
 * when the STORED switch is on and the body does not turn it off. `info` and
 * an unchanged `motd` are never affected.
 */
export function checkMotdSave(
  storedEnabled: boolean,
  storedMotd: string | null,
  input: PutGuildIngameText,
): MotdSaveGate {
  if (input.motd === undefined) return 'ok';
  if (normaliseForStorage(input.motd) === storedMotd) return 'ok';
  if (input.motdEvents?.enabled === true) return 'enabled-with-motd';
  if (storedEnabled && input.motdEvents === undefined) return 'follows-events';
  return 'ok';
}

/** The gate's HTTP error; null when the save may go on. */
export function motdSaveError(
  gate: MotdSaveGate,
): BadRequestException | ConflictException | null {
  if (gate === 'enabled-with-motd') {
    return new BadRequestException({
      motd: ['Leave the Message of the Day unchanged while following events'],
    });
  }
  if (gate === 'follows-events') return motdFollowsEventsConflict();
  return null;
}

/** D7 — 409 for a manual MOTD write (save or Adopt) while the switch is on. */
export function motdFollowsEventsConflict(): ConflictException {
  return new ConflictException({
    message: 'The Message of the Day follows this week’s events',
    code: MOTD_FOLLOWS_EVENTS,
  });
}

/** The `guild_profiles` settings columns (default opener stored as NULL). */
export interface MotdSettingsColumns {
  motdFollowsEvents: boolean;
  motdEventsOpener: string | null;
  timezone: string | null;
}

export function motdSettingsColumns(
  block: PutGuildMotdEvents,
): MotdSettingsColumns {
  return {
    motdFollowsEvents: block.enabled,
    motdEventsOpener:
      block.opener === MOTD_EVENTS_DEFAULT_OPENER ? null : block.opener,
    timezone: block.timezone,
  };
}

/**
 * The editor DTO with the `motdEvents` block; `game.motd.changedInGame`
 * follows the §3 table (identical to today's rule while the switch is off).
 */
export function withMotdEvents(
  dto: GuildIngameText,
  block: Omit<GuildMotdEvents, 'inGameBehind'>,
  state: MotdSyncState,
): GuildIngameText {
  const motdEvents = { ...block, inGameBehind: state.inGameBehind };
  const report = dto.game?.motd;
  if (!dto.game || !report) return { ...dto, motdEvents };
  const motd = { ...report, changedInGame: state.changedInGame };
  return { ...dto, game: { ...dto.game, motd }, motdEvents };
}
