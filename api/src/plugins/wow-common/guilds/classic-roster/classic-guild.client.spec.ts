/**
 * ROK-2266 — the Classic guild client wires token → realmed fetch, reports
 * whether keys are configured (D7) and lets a missing-keys error through
 * (Sync now → 503). `fetch` is mocked (AC16).
 */
import { Test } from '@nestjs/testing';
import { BlizzardNotConfiguredError } from '../../blizzard-not-configured.error';
import { BlizzardAuthService } from '../../blizzard-auth.service';
import { SettingsService } from '../../../../settings/settings.service';
import { BlizzardClassicGuildClient } from './classic-guild.client';
import type { ClassicGuildTarget } from './classic-guild.fetch';

const TARGET: ClassicGuildTarget = {
  region: 'eu',
  realmSlug: 'firemaw',
  guildSlug: 'guild02',
  prefix: 'classicann',
};

const auth = { getAccessToken: jest.fn<Promise<string>, [string]>() };
const settings = { getBlizzardConfig: jest.fn() };
const delay = jest.fn<Promise<void>, [number]>(() => Promise.resolve());
let fetchSpy: jest.SpyInstance;

let client: BlizzardClassicGuildClient;

beforeEach(async () => {
  const moduleRef = await Test.createTestingModule({
    providers: [
      BlizzardClassicGuildClient,
      { provide: BlizzardAuthService, useValue: auth },
      { provide: SettingsService, useValue: settings },
    ],
  }).compile();
  client = moduleRef.get(BlizzardClassicGuildClient);
  fetchSpy = jest.spyOn(global, 'fetch');
  auth.getAccessToken.mockReset().mockResolvedValue('tok-eu');
  settings.getBlizzardConfig.mockReset();
  delay.mockClear();
});

afterEach(() => fetchSpy.mockRestore());

describe('BlizzardClassicGuildClient', () => {
  it('fetches the roster with a token for the target region', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ guild: { id: 9 }, members: [] })),
    );
    const out = await client.fetchRoster(TARGET, delay);
    expect(out).toEqual({
      kind: 'found',
      value: { blizzardGuildId: 9, members: [] },
    });
    expect(auth.getAccessToken).toHaveBeenCalledWith('eu');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://eu.api.blizzard.com/data/wow/guild/firemaw/guild02/roster?namespace=profile-classicann-eu&locale=en_US',
      { headers: { Authorization: 'Bearer tok-eu' } },
    );
  });

  it('passes the injected delay through to the 429 backoff', async () => {
    fetchSpy
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(new Response('{}', { status: 403 }));
    await expect(client.fetchSummary(TARGET, delay)).resolves.toEqual({
      kind: 'unavailable',
    });
    expect(delay.mock.calls).toEqual([[1000]]);
  });

  it('lets BlizzardNotConfiguredError through without calling Blizzard', async () => {
    auth.getAccessToken.mockRejectedValueOnce(new BlizzardNotConfiguredError());
    await expect(client.fetchRoster(TARGET, delay)).rejects.toBeInstanceOf(
      BlizzardNotConfiguredError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, boolean]>([
    ['configured', { clientId: 'id', clientSecret: 'secret' }, true],
    ['not configured', null, false],
  ])('isConfigured reports %s', async (_label, config, expected) => {
    settings.getBlizzardConfig.mockResolvedValueOnce(config);
    await expect(client.isConfigured()).resolves.toBe(expected);
  });
});
