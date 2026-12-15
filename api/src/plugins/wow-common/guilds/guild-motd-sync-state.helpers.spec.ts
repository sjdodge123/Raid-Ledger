import type { GameFieldState } from './guild-ingame-game-text.helpers';
import { motdSyncState } from './guild-motd-sync-state.helpers';

/** ROK-2458 §3 — the "behind" / "changed in game" table, row by row. */
const HU = '2026-12-14T12:00:00.000000Z';
const BEFORE = '2026-12-14T11:00:00.000000Z';
const AFTER = '2026-12-14T13:00:00.000000Z';

const never: GameFieldState = {
  text: null,
  reportedAt: null,
  reportedBy: null,
  acked: false,
};
const report = (
  text: string | null,
  reportedAt: string,
  acked = false,
): GameFieldState => ({ text, reportedAt, reportedBy: null, acked });

const on = (hubText: string | null, r: GameFieldState) =>
  motdSyncState({ followsEvents: true, hubText, hubUpdatedAt: HU, report: r });
const off = (hubText: string | null, r: GameFieldState) =>
  motdSyncState({ followsEvents: false, hubText, hubUpdatedAt: HU, report: r });

describe('motdSyncState — switch on (spec §3 table)', () => {
  it('row 1: hub text null → neither', () => {
    expect(on(null, report('Game', AFTER))).toEqual({
      changedInGame: false,
      inGameBehind: false,
    });
  });

  it('row 2: no report → behind', () => {
    expect(on('Hub', never)).toEqual({
      changedInGame: false,
      inGameBehind: true,
    });
  });

  it('row 3: report equals hub → neither (a matching report clears behind)', () => {
    expect(on('Hub', report('Hub', BEFORE))).toEqual({
      changedInGame: false,
      inGameBehind: false,
    });
  });

  it('row 4: differs and the hub is newer → behind', () => {
    expect(on('Hub', report('Game', BEFORE))).toEqual({
      changedInGame: false,
      inGameBehind: true,
    });
  });

  it('row 5: differs, report not older, not acked → changed in game', () => {
    expect(on('Hub', report('Game', AFTER))).toEqual({
      changedInGame: true,
      inGameBehind: false,
    });
    expect(on('Hub', report('Game', HU))).toEqual({
      changedInGame: true,
      inGameBehind: false,
    });
  });

  it('row 6: differs, report not older, acked (Keep hub text) → behind', () => {
    expect(on('Hub', report('Game', AFTER, true))).toEqual({
      changedInGame: false,
      inGameBehind: true,
    });
  });

  it('a reported-empty box against hub text is not equal (row 4/5, not 3)', () => {
    expect(on('Hub', report(null, BEFORE)).inGameBehind).toBe(true);
    expect(on('Hub', report(null, AFTER)).changedInGame).toBe(true);
  });
});

describe('motdSyncState — switch off is exactly today', () => {
  it('never behind; changedInGame follows isChangedInGame', () => {
    expect(off('Hub', never)).toEqual({
      changedInGame: false,
      inGameBehind: false,
    });
    expect(off('Hub', report('Game', BEFORE))).toEqual({
      changedInGame: true,
      inGameBehind: false,
    });
    expect(off('Hub', report('Game', AFTER, true))).toEqual({
      changedInGame: false,
      inGameBehind: false,
    });
    expect(off('Hub', report('Hub', AFTER))).toEqual({
      changedInGame: false,
      inGameBehind: false,
    });
  });
});
