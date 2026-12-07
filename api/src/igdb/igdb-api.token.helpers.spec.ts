/**
 * ROK-2416 — `fetchTwitchToken`: the request carries a timeout signal, and a
 * refused token request logs one warn line with the status only (never the
 * response body, never an error-level line).
 */
import { Logger } from '@nestjs/common';
import { fetchTwitchToken } from './igdb-api.helpers';

const BODY_MARKER = 'invalid client secret-body-marker';

function tokenResponse(): Response {
  return new Response(
    JSON.stringify({ access_token: 'tok', expires_in: 3600 }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('fetchTwitchToken (ROK-2416)', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('passes an AbortSignal so a hung request cannot hold the caller', async () => {
    fetchSpy.mockResolvedValue(tokenResponse());
    const { token } = await fetchTwitchToken('id', 'secret');
    expect(token).toBe('tok');
    const init = fetchSpy.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('logs a refusal at warn with the status, without the body or secrets', async () => {
    fetchSpy.mockResolvedValue(
      new Response(BODY_MARKER, { status: 403, statusText: 'Forbidden' }),
    );
    await expect(fetchTwitchToken('id', 'top-secret')).rejects.toThrow(
      'Failed to get IGDB access token',
    );
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const line = String(warnSpy.mock.calls[0]?.[0]);
    expect(line).toContain('status=403');
    expect(line).not.toContain(BODY_MARKER);
    expect(line).not.toContain('top-secret');
  });
});
