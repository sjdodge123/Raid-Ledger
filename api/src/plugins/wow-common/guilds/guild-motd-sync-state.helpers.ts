/**
 * ROK-2458 §3 — "In game is behind" vs "Changed in game" for the MOTD (pure).
 * Switch off: today's `isChangedInGame`, never behind (D6). Switch on: the
 * spec's six-row table; the two flags are never both true.
 */
import {
  isChangedInGame,
  type GameFieldState,
} from './guild-ingame-game-text.helpers';

export interface MotdSyncInput {
  followsEvents: boolean;
  /** Hub MOTD text (null = unset). */
  hubText: string | null;
  /** `ingame_motd_updated_at` as UTC text (null = never stamped). */
  hubUpdatedAt: string | null;
  /** The game's last MOTD report (`gameFieldOf(row, 'motd')`). */
  report: GameFieldState;
}

export interface MotdSyncState {
  changedInGame: boolean;
  inGameBehind: boolean;
}

const ms = (iso: string | null): number =>
  iso === null ? Number.NEGATIVE_INFINITY : new Date(iso).getTime();

export function motdSyncState(input: MotdSyncInput): MotdSyncState {
  const { report, hubText } = input;
  if (!input.followsEvents) {
    return {
      changedInGame: isChangedInGame(report, hubText),
      inGameBehind: false,
    };
  }
  if (hubText === null) return { changedInGame: false, inGameBehind: false };
  if (report.reportedAt === null) {
    return { changedInGame: false, inGameBehind: true };
  }
  if ((report.text ?? '') === hubText) {
    return { changedInGame: false, inGameBehind: false };
  }
  const hubNewer = ms(input.hubUpdatedAt) > ms(report.reportedAt);
  if (hubNewer || report.acked) {
    return { changedInGame: false, inGameBehind: true };
  }
  return { changedInGame: true, inGameBehind: false };
}
