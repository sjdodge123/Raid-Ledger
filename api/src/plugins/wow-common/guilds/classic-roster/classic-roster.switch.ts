/**
 * ROK-2266 D11 — the Classic guild roster sync kill switch.
 *
 * Admin setting `wow_classic_guild_roster_sync`: `'false'` = off, absent (or
 * anything else) = on. Independent of the Forever Armory switch
 * (`wow_forever_armory_import`) — neither one gates the other.
 */
import { ForbiddenException } from '@nestjs/common';
import type { SettingKey } from '../../../../drizzle/schema/app-settings';
import type { SettingsService } from '../../../../settings/settings.service';

/**
 * Plugin-owned key, not in core `SETTING_KEYS`; `SettingKey` is a closed
 * union, so it is cast (precedent: `forever.settings.ts`).
 */
export const WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY =
  'wow_classic_guild_roster_sync' as SettingKey;

/** The Classic roster setting keys, for the plugin manifest (L4). */
export const CLASSIC_ROSTER_SETTING_KEYS: string[] = [
  WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY,
];

/** 403 copy when an admin has turned the Classic roster sync off. */
export const CLASSIC_ROSTER_SYNC_OFF_MESSAGE =
  'Classic guild roster sync is turned off';

/** True unless an admin stored exactly `'false'`. */
export async function isClassicRosterSyncEnabled(
  settings: Pick<SettingsService, 'get'>,
): Promise<boolean> {
  return (await settings.get(WOW_CLASSIC_GUILD_ROSTER_SYNC_KEY)) !== 'false';
}

/**
 * Refuse a manual Classic sync while the switch is off.
 * @throws ForbiddenException {@link CLASSIC_ROSTER_SYNC_OFF_MESSAGE}
 */
export async function assertClassicRosterSyncEnabled(
  settings: Pick<SettingsService, 'get'>,
): Promise<void> {
  if (!(await isClassicRosterSyncEnabled(settings))) {
    throw new ForbiddenException(CLASSIC_ROSTER_SYNC_OFF_MESSAGE);
  }
}
