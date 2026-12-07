import type { ConfigService } from '@nestjs/config';
import * as igdbApi from '../../../igdb/igdb-api.helpers';
import type { SettingsService } from '../../../settings/settings.service';
import { TwitchAppTokenService } from './twitch-app-token.service';

const HOUR = 3_600_000;

function build(
  dbConfig: { clientId: string; clientSecret: string } | null,
  env: Record<string, string | undefined> = {},
) {
  const getIgdbConfig = jest.fn().mockResolvedValue(dbConfig);
  const settings = { getIgdbConfig } as unknown as SettingsService;
  const config = {
    get: jest.fn((k: string) => env[k]),
  } as unknown as ConfigService;
  return new TwitchAppTokenService(settings, config);
}

describe('ROK-2410 TwitchAppTokenService', () => {
  let mint: jest.SpyInstance;
  let n: number;
  beforeEach(() => {
    n = 0;
    mint = jest.spyOn(igdbApi, 'fetchTwitchToken').mockImplementation(() => {
      n += 1;
      return Promise.resolve({
        token: `tok${n}`,
        expiry: new Date(Date.now() + HOUR),
      });
    });
  });
  afterEach(() => mint.mockRestore());

  it('caches the token until expiry', async () => {
    const svc = build({ clientId: 'db-id', clientSecret: 'db-secret' });
    const a = await svc.getAuth();
    const b = await svc.getAuth();
    expect(a).toEqual({ clientId: 'db-id', token: 'tok1' });
    expect(b.token).toBe('tok1');
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('mints again once the cached token has expired', async () => {
    mint.mockImplementationOnce(() =>
      Promise.resolve({ token: 'old', expiry: new Date(Date.now() - 1) }),
    );
    const svc = build({ clientId: 'db-id', clientSecret: 'db-secret' });
    expect((await svc.getAuth()).token).toBe('old');
    expect((await svc.getAuth()).token).toBe('tok1');
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it('is single-flight: concurrent callers share one mint', async () => {
    const svc = build({ clientId: 'db-id', clientSecret: 'db-secret' });
    const [a, b, c] = await Promise.all([
      svc.getAuth(),
      svc.getAuth(),
      svc.getAuth(),
    ]);
    expect(mint).toHaveBeenCalledTimes(1);
    expect([a.token, b.token, c.token]).toEqual(['tok1', 'tok1', 'tok1']);
  });

  it('IGDB_UPDATED clears the cached token', async () => {
    const svc = build({ clientId: 'db-id', clientSecret: 'db-secret' });
    await svc.getAuth();
    svc.handleCredentialsUpdated();
    expect((await svc.getAuth()).token).toBe('tok2');
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it('prefers the DB config over the env pair', async () => {
    const svc = build(
      { clientId: 'db-id', clientSecret: 'db-secret' },
      { IGDB_CLIENT_ID: 'env-id', IGDB_CLIENT_SECRET: 'env-secret' },
    );
    await svc.getAuth();
    expect(mint).toHaveBeenCalledWith('db-id', 'db-secret');
  });

  it('falls back to the env pair, and reports no credentials when it is incomplete', async () => {
    const envSvc = build(null, {
      IGDB_CLIENT_ID: 'env-id',
      IGDB_CLIENT_SECRET: 'env-secret',
    });
    expect(await envSvc.hasCredentials()).toBe(true);
    await envSvc.getAuth();
    expect(mint).toHaveBeenCalledWith('env-id', 'env-secret');
    const none = build(null, { IGDB_CLIENT_ID: 'env-id' });
    expect(await none.hasCredentials()).toBe(false);
    await expect(none.getAuth()).rejects.toThrow(
      'Twitch credentials not configured',
    );
  });
});
