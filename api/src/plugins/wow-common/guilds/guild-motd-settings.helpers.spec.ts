import { BadRequestException, ConflictException } from '@nestjs/common';
import type { GuildIngameText } from '@raid-ledger/contract';
import {
  checkMotdSave,
  motdSaveError,
  motdSettingsColumns,
  withMotdEvents,
} from './guild-motd-settings.helpers';

/** ROK-2458 D1/D7 — the settings gate, columns and DTO block. */
const AT = '2026-12-14T12:00:00.000Z';
const on = { enabled: true, opener: 'Raids need you!', timezone: null };
const off = { ...on, enabled: false };
const changed = { motd: 'Manual', baseMotdUpdatedAt: AT };

describe('checkMotdSave', () => {
  it('no motd, or an unchanged motd (after normalising), is always ok', () => {
    expect(checkMotdSave(true, 'Hub', {})).toBe('ok');
    expect(
      checkMotdSave(true, 'Hub', { info: 'x', baseInfoUpdatedAt: AT }),
    ).toBe('ok');
    expect(
      checkMotdSave(true, 'Hub', { motd: 'Hub  ', baseMotdUpdatedAt: AT }),
    ).toBe('ok');
  });

  it('enabled: true with a changed motd is the 400 (stored on or off)', () => {
    expect(checkMotdSave(false, 'Hub', { ...changed, motdEvents: on })).toBe(
      'enabled-with-motd',
    );
    expect(checkMotdSave(true, 'Hub', { ...changed, motdEvents: on })).toBe(
      'enabled-with-motd',
    );
  });

  it('stored on and no block: a changed motd is the 409', () => {
    expect(checkMotdSave(true, 'Hub', changed)).toBe('follows-events');
  });

  it('stored on but the body turns it off: the manual motd goes through', () => {
    expect(checkMotdSave(true, 'Hub', { ...changed, motdEvents: off })).toBe(
      'ok',
    );
  });

  it('stored off, no block: today', () => {
    expect(checkMotdSave(false, 'Hub', changed)).toBe('ok');
  });
});

describe('motdSaveError', () => {
  it('maps the gate to a field-keyed 400, a coded 409 or nothing', () => {
    const bad = motdSaveError('enabled-with-motd');
    expect(bad).toBeInstanceOf(BadRequestException);
    expect(bad?.getResponse()).toEqual({ motd: [expect.any(String)] });
    const conflict = motdSaveError('follows-events');
    expect(conflict).toBeInstanceOf(ConflictException);
    expect(conflict?.getResponse()).toMatchObject({
      code: 'MOTD_FOLLOWS_EVENTS',
    });
    expect(motdSaveError('ok')).toBeNull();
  });
});

describe('motdSettingsColumns', () => {
  it('stores the default opener as NULL and any other verbatim', () => {
    expect(motdSettingsColumns(on)).toEqual({
      motdFollowsEvents: true,
      motdEventsOpener: null,
      timezone: null,
    });
    expect(
      motdSettingsColumns({ ...off, opener: 'Come raid', timezone: 'UTC' }),
    ).toEqual({
      motdFollowsEvents: false,
      motdEventsOpener: 'Come raid',
      timezone: 'UTC',
    });
  });
});

describe('withMotdEvents', () => {
  const block = {
    enabled: true,
    opener: 'Raids need you!',
    timezone: null,
    effectiveTimezone: 'UTC',
    timezoneAbbr: 'UTC',
    defaultTimezoneAbbr: 'UTC',
    preview: 'Raids need you!',
  };
  const report = {
    gameText: 'Game',
    gameReportedAt: AT,
    changedInGame: true,
  };
  const dto: GuildIngameText = {
    guildId: 1,
    motd: null,
    info: null,
    viewer: { canEdit: true },
    game: { motd: report, info: null },
  };

  it('adds the block and rewrites game.motd.changedInGame from the state', () => {
    const out = withMotdEvents(dto, block, {
      changedInGame: false,
      inGameBehind: true,
    });
    expect(out.motdEvents).toEqual({ ...block, inGameBehind: true });
    expect(out.game?.motd?.changedInGame).toBe(false);
    expect(out.game?.info).toBeNull();
  });

  it('leaves a null game.motd null', () => {
    const out = withMotdEvents(
      { ...dto, game: { motd: null, info: null } },
      block,
      { changedInGame: false, inGameBehind: true },
    );
    expect(out.game).toEqual({ motd: null, info: null });
  });
});
