/**
 * ROK-2458 — the composed MOTD's "Sign up" address is the deployer-configured
 * one only: with none configured the text has no "Sign up" and never the
 * `localhost` fallback, and the omission is warned once, not per compose.
 */
import { Logger } from '@nestjs/common';
import type { SettingsService } from '../../../settings/settings.service';
import type { Db } from './guild-ingame-text.queries';
import { MOTD_HOST_MAX } from './guild-motd-compose.helpers';
import {
  GuildMotdEventsService,
  type MotdEventsSettings,
} from './guild-motd-events.service';

jest.mock('./guild-motd-events.queries', () => ({
  findMotdEvents: jest.fn().mockResolvedValue([]),
  countOccupiedRoles: jest.fn().mockResolvedValue(new Map()),
  findMotdSettings: jest.fn(),
}));

const SETTINGS: MotdEventsSettings = {
  enabled: true,
  opener: 'Raids need you!',
  timezone: null,
  effectiveTimezone: 'UTC',
  defaultTimezone: 'UTC',
};

const trusted = jest.fn<Promise<string | null>, []>();
const fallback = jest.fn<Promise<string>, []>();

function build(): GuildMotdEventsService {
  const settings = {
    getTrustedClientUrl: trusted,
    getClientUrl: fallback,
  } as unknown as SettingsService;
  return new GuildMotdEventsService({} as Db, settings);
}

beforeEach(() => {
  trusted.mockReset();
  fallback.mockReset().mockResolvedValue('http://localhost:5173');
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GuildMotdEventsService — the "Sign up" address', () => {
  it('no configured address: no "Sign up" and no localhost, warned once', async () => {
    trusted.mockResolvedValue(null);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const service = build();
    const first = await service.previewWith(7, SETTINGS);
    await service.previewWith(7, SETTINGS);
    expect(first).toBe('Raids need you!');
    expect(first).not.toMatch(/Sign up|localhost/);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('each cause (none configured, too long) is warned once', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const service = build();
    trusted.mockResolvedValue(null);
    await service.previewWith(7, SETTINGS);
    await service.previewWith(7, SETTINGS);
    trusted.mockResolvedValue(
      `https://${'a'.repeat(MOTD_HOST_MAX + 1)}.example`,
    );
    const text = await service.previewWith(7, SETTINGS);
    await service.previewWith(7, SETTINGS);
    expect(text).not.toMatch(/Sign up/);
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining('no public site address'),
      expect.stringContaining('too long'),
    ]);
  });

  it('a configured address is advertised without its scheme', async () => {
    trusted.mockResolvedValue('https://raid.gamernight.net/');
    const text = await build().previewWith(7, SETTINGS);
    expect(text).toBe('Raids need you! Sign up: raid.gamernight.net');
  });
});
