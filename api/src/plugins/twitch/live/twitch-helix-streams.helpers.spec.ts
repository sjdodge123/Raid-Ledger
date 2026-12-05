import {
  buildStreamsUrls,
  fetchLiveStreams,
  fetchStreamsBatch,
  type HelixTokenSource,
} from './twitch-helix-streams.helpers';

function tokens(): HelixTokenSource & {
  getAuth: jest.Mock;
  invalidate: jest.Mock;
} {
  let n = 0;
  return {
    getAuth: jest.fn(() => {
      n += 1;
      return Promise.resolve({ clientId: 'cid', token: `t${n}` });
    }),
    invalidate: jest.fn(),
  };
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`expected ${label} to be present`);
  }
  return value;
}

function stream(id: string, login: string) {
  return {
    id: `s-${id}`,
    user_id: id,
    user_login: login,
    user_name: login.toUpperCase(),
    game_name: 'Game',
    title: 'Title',
    type: 'live',
    started_at: '2026-12-05T10:00:00Z',
  };
}

function okResponse(data: unknown[]): Response {
  return new Response(JSON.stringify({ data }), { status: 200 });
}

function abortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

describe('ROK-2410 Helix streams batching', () => {
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchSpy.mockRestore());

  it('Given 250 logins + 30 ids, When batched, Then 3 login + 1 id requests of ≤100 repeated params and no commas', () => {
    const logins = Array.from({ length: 250 }, (_, i) => `login${i}`);
    const ids = Array.from({ length: 30 }, (_, i) => `${1000 + i}`);
    const urls = buildStreamsUrls(ids, logins);
    const parsed = urls.map((u) => new URL(u));
    const idReqs = parsed.filter((u) => u.searchParams.has('user_id'));
    const loginReqs = parsed.filter((u) => u.searchParams.has('user_login'));
    expect(idReqs).toHaveLength(1);
    expect(loginReqs).toHaveLength(3);
    expect(
      loginReqs.map((u) => u.searchParams.getAll('user_login').length),
    ).toEqual([100, 100, 50]);
    expect(idReqs[0]?.searchParams.getAll('user_id')).toHaveLength(30);
    for (const u of urls) expect(u).not.toMatch(/,|%2C/i);
    for (const u of parsed) expect(u.searchParams.get('first')).toBe('100');
  });

  it('dedupes values and lowercases logins', () => {
    const urls = buildStreamsUrls(['1', '1'], ['Ninja', 'ninja']);
    const all = urls.map((u) => new URL(u));
    expect(all[0]?.searchParams.getAll('user_id')).toEqual(['1']);
    expect(all[1]?.searchParams.getAll('user_login')).toEqual(['ninja']);
  });

  it('sends one request per batch, sequentially, with Client-Id and bearer headers', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(okResponse([])));
    const logins = Array.from({ length: 150 }, (_, i) => `login${i}`);
    await fetchLiveStreams([], logins, tokens());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const init: RequestInit = must(fetchSpy.mock.calls[0], 'fetch call')[1];
    expect(init.headers).toEqual({
      'Client-Id': 'cid',
      Authorization: 'Bearer t1',
    });
  });

  it('keeps only type "live" streams', async () => {
    fetchSpy.mockResolvedValueOnce(
      okResponse([stream('1', 'a'), { ...stream('2', 'b'), type: '' }]),
    );
    const out = await fetchStreamsBatch(
      'https://x/streams?user_id=1',
      tokens(),
    );
    expect(out.map((s) => s.user_id)).toEqual(['1']);
  });

  it('Given a 401, Then the token is invalidated and the batch retried once with a fresh token', async () => {
    const t = tokens();
    fetchSpy
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(okResponse([stream('1', 'a')]));
    const out = await fetchStreamsBatch('https://x/streams?user_id=1', t);
    expect(t.invalidate).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const second = fetchSpy.mock.calls[1]?.[1] as RequestInit;
    expect(second.headers).toEqual({
      'Client-Id': 'cid',
      Authorization: 'Bearer t2',
    });
    expect(out).toHaveLength(1);
  });

  it('Given a second 401, Then the batch fails', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    await expect(
      fetchStreamsBatch('https://x/streams?user_id=1', tokens()),
    ).rejects.toThrow('Helix streams request failed: 401');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('Given abort, Then one retry then throw', async () => {
    fetchSpy.mockRejectedValue(abortError());
    await expect(
      fetchStreamsBatch('https://x/streams?user_id=1', tokens()),
    ).rejects.toThrow('The operation was aborted');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('Given one abort, Then the retry succeeds', async () => {
    fetchSpy
      .mockRejectedValueOnce(abortError())
      .mockResolvedValueOnce(okResponse([stream('1', 'a')]));
    const out = await fetchStreamsBatch(
      'https://x/streams?user_id=1',
      tokens(),
    );
    expect(out).toHaveLength(1);
  });

  it('Given a 429, Then the batch fails without a tight retry', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 429 }));
    await expect(
      fetchStreamsBatch('https://x/streams?user_id=1', tokens()),
    ).rejects.toThrow('Helix streams request failed: 429');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('a failing batch fails the whole call', async () => {
    fetchSpy
      .mockResolvedValueOnce(okResponse([]))
      .mockResolvedValueOnce(new Response('', { status: 500 }));
    const logins = Array.from({ length: 150 }, (_, i) => `login${i}`);
    await expect(fetchLiveStreams([], logins, tokens())).rejects.toThrow(
      'Helix streams request failed: 500',
    );
  });
});
