/**
 * ROK-2416 — `fetchTwitchToken`: the request carries a timeout signal, and a
 * refused token request logs one warn line with the status only (never the
 * response body, never an error-level line).
 */
import { Logger } from '@nestjs/common';
import { must } from '../common/testing/narrow';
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
    const init = must(fetchSpy.mock.calls[0], 'fetch call')[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('logs a refusal at warn with the status, without the body or secrets', async () => {
    const refused = new Response(BODY_MARKER, {
      status: 403,
      statusText: 'Forbidden',
    });
    const cancelSpy = jest.spyOn(must(refused.body, 'response body'), 'cancel');
    fetchSpy.mockResolvedValue(refused);
    await expect(fetchTwitchToken('id', 'top-secret')).rejects.toThrow(
      'Failed to get IGDB access token',
    );
    // The unread body is released, so the socket is not held until GC.
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const line = String(must(warnSpy.mock.calls[0], 'warn call')[0]);
    expect(line).toContain('status=403');
    expect(line).not.toContain(BODY_MARKER);
    expect(line).not.toContain('top-secret');
  });
});
