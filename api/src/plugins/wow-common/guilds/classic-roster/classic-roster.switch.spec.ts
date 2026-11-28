/**
 * ROK-2266 D11 — the Classic roster switch reads only its own key: `'false'`
 * turns it off, absent or anything else leaves it on; the Forever key is
 * never consulted.
 */
import { ForbiddenException } from '@nestjs/common';
import { WOW_FOREVER_ARMORY_IMPORT_KEY } from '../../forever.settings';
import {
  assertClassicRosterSyncEnabled,
  CLASSIC_ROSTER_SETTING_KEYS,
  CLASSIC_ROSTER_SYNC_OFF_MESSAGE,
  isClassicRosterSyncEnabled,
  WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY,
} from './classic-roster.switch';

function settingsWith(values: Record<string, string>) {
  return {
    get: jest.fn((key: string) => Promise.resolve(values[key] ?? null)),
  };
}

describe('isClassicRosterSyncEnabled', () => {
  it('is on when the setting is absent', async () => {
    await expect(isClassicRosterSyncEnabled(settingsWith({}))).resolves.toBe(
      true,
    );
  });

  it.each(['true', 'TRUE', '0', ''])('is on for %p', async (value) => {
    const settings = settingsWith({
      [WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY]: value,
    });
    await expect(isClassicRosterSyncEnabled(settings)).resolves.toBe(true);
  });

  it("is off only for exactly 'false'", async () => {
    const settings = settingsWith({
      [WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY]: 'false',
    });
    await expect(isClassicRosterSyncEnabled(settings)).resolves.toBe(false);
  });

  it('ignores the Forever Armory switch', async () => {
    const settings = settingsWith({ [WOW_FOREVER_ARMORY_IMPORT_KEY]: 'false' });
    await expect(isClassicRosterSyncEnabled(settings)).resolves.toBe(true);
    expect(settings.get.mock.calls).toEqual([
      [WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY],
    ]);
  });

  it('declares its key for the plugin manifest', () => {
    expect(CLASSIC_ROSTER_SETTING_KEYS).toEqual([
      'wow_classic_guild_roster_sync',
    ]);
  });
});

describe('assertClassicRosterSyncEnabled', () => {
  it('passes while the switch is on', async () => {
    await expect(
      assertClassicRosterSyncEnabled(settingsWith({})),
    ).resolves.toBeUndefined();
  });

  it('throws a 403 with the off copy while the switch is off', async () => {
    const settings = settingsWith({
      [WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY]: 'false',
    });
    const err: unknown = await assertClassicRosterSyncEnabled(settings).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err instanceof ForbiddenException ? err.message : null).toBe(
      CLASSIC_ROSTER_SYNC_OFF_MESSAGE,
    );
  });
});
