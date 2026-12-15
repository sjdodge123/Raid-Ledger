/**
 * ROK-2458 — `decorate` loads the MOTD settings once per editor GET and
 * hands them to `previewWith` (no second `loadSettings`), switch on or off.
 */
import type { GuildIngameText } from '@raid-ledger/contract';
import type { Db } from './guild-ingame-text.queries';
import type {
  GuildMotdEventsService,
  MotdEventsSettings,
} from './guild-motd-events.service';
import { GuildMotdSettingsService } from './guild-motd-settings.service';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const settingsOff: MotdEventsSettings = {
  enabled: false,
  opener: 'Raids need you!',
  timezone: null,
  effectiveTimezone: 'UTC',
  defaultTimezone: 'UTC',
};
const dto: GuildIngameText = {
  guildId: 7,
  motd: null,
  info: null,
  viewer: { canEdit: true },
  game: { motd: null, info: null },
};

const loadSettings = jest.fn<Promise<MotdEventsSettings | null>, unknown[]>();
const previewWith = jest.fn<Promise<string>, unknown[]>();
const preview = jest.fn<Promise<string | null>, unknown[]>();
let service: GuildMotdSettingsService;

beforeEach(() => {
  loadSettings.mockReset().mockResolvedValue(settingsOff);
  previewWith.mockReset().mockResolvedValue('Raids need you!');
  preview.mockReset().mockResolvedValue('Raids need you!');
  const events = {
    loadSettings,
    previewWith,
    preview,
  } as unknown as GuildMotdEventsService;
  service = new GuildMotdSettingsService({} as Db, events);
});

describe('GuildMotdSettingsService.decorate', () => {
  it('switch off: one settings load, the preview from those settings, enabled false', async () => {
    const out = await service.decorate(dto, null, null, NOW);
    expect(loadSettings).toHaveBeenCalledTimes(1);
    expect(preview).not.toHaveBeenCalled();
    expect(previewWith).toHaveBeenCalledTimes(1);
    expect(previewWith).toHaveBeenCalledWith(7, settingsOff, NOW);
    expect(out.motdEvents).toEqual(
      expect.objectContaining({
        enabled: false,
        inGameBehind: false,
        preview: 'Raids need you!',
      }),
    );
  });

  it('switch on: the preview from those settings, enabled true', async () => {
    const settingsOn: MotdEventsSettings = { ...settingsOff, enabled: true };
    loadSettings.mockResolvedValue(settingsOn);
    previewWith.mockResolvedValue('Raids need you! Fri 20:00 MC');
    const out = await service.decorate(dto, null, null, NOW);
    expect(loadSettings).toHaveBeenCalledTimes(1);
    expect(preview).not.toHaveBeenCalled();
    expect(previewWith).toHaveBeenCalledTimes(1);
    expect(previewWith).toHaveBeenCalledWith(7, settingsOn, NOW);
    expect(out.motdEvents).toEqual(
      expect.objectContaining({
        enabled: true,
        preview: 'Raids need you! Fri 20:00 MC',
      }),
    );
  });

  it('a non-wow_guild (null settings) returns the dto unchanged and composes nothing', async () => {
    loadSettings.mockResolvedValue(null);
    const out = await service.decorate(dto, null, null, NOW);
    expect(out).toBe(dto);
    expect(previewWith).not.toHaveBeenCalled();
  });
});
