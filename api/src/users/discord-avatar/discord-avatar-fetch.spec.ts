import {
  DISCORD_AVATAR_MAX_BYTES,
  fetchDiscordAvatar,
  parseDiscordAvatarUpstream,
  type DiscordAvatarHttp,
} from './discord-avatar-fetch';

const URL_OK =
  'https://cdn.discordapp.com/avatars/123456789012345678/0123456789abcdef0123456789abcdef.png?size=64';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

function http(...answers: Array<Response | Error>): {
  stub: DiscordAvatarHttp;
  request: jest.Mock;
} {
  const request = jest.fn();
  // Reject anything that is not a Response: a host-realm DOMException fails
  // `instanceof Error` inside the jest sandbox, so branching on Error would
  // RESOLVE the timeout below as if it were a Response (ROK-2420 fix round 3).
  for (const a of answers) {
    if (a instanceof Response) request.mockResolvedValueOnce(a);
    else request.mockRejectedValueOnce(a);
  }
  return { stub: { request }, request };
}

const png = (status = 200, headers: Record<string, string> = {}) =>
  new Response(status === 200 ? PNG : null, {
    status,
    headers: { 'content-type': 'image/png', ...headers },
  });

describe('parseDiscordAvatarUpstream (ROK-2420 D1 SSRF guard)', () => {
  it('accepts only https cdn.discordapp.com /avatars/ URLs', () => {
    expect(parseDiscordAvatarUpstream(URL_OK)?.hostname).toBe(
      'cdn.discordapp.com',
    );
  });

  it.each([
    'http://cdn.discordapp.com/avatars/1/a.png',
    'https://media.discordapp.net/avatars/1/a.png',
    'https://cdn.discordapp.com.evil.test/avatars/1/a.png',
    'https://u:p@cdn.discordapp.com/avatars/1/a.png',
    'https://cdn.discordapp.com:8443/avatars/1/a.png',
    'https://cdn.discordapp.com/attachments/1/a.png',
    'not a url',
  ])('refuses %s', (raw) => {
    expect(parseDiscordAvatarUpstream(raw)).toBeNull();
  });
});

describe('fetchDiscordAvatar (ROK-2420 D1)', () => {
  it('requests with redirect "error" and a timeout signal, returns the bytes', async () => {
    const { stub, request } = http(png());
    const out = await fetchDiscordAvatar(stub, URL_OK);
    expect(out).toEqual({ kind: 'ok', bytes: PNG, contentType: 'image/png' });
    const [url, init] = request.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(URL_OK);
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('never calls out for a URL outside the allow-list', async () => {
    const { stub, request } = http(png());
    const out = await fetchDiscordAvatar(stub, 'https://evil.test/avatars/x');
    expect(out).toEqual({ kind: 'failed' });
    expect(request).not.toHaveBeenCalled();
  });

  it('reports a Discord 404 as not_found without a retry', async () => {
    const { stub, request } = http(png(404));
    expect(await fetchDiscordAvatar(stub, URL_OK)).toEqual({
      kind: 'not_found',
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retries once on a connection error, inside the same 5 s budget', async () => {
    const { stub, request } = http(new TypeError('fetch failed'), png());
    expect((await fetchDiscordAvatar(stub, URL_OK)).kind).toBe('ok');
    expect(request).toHaveBeenCalledTimes(2);
    const calls = request.mock.calls as Array<[URL, RequestInit]>;
    expect(calls[1]?.[1].signal).toBe(calls[0]?.[1].signal);
  });

  it('does not retry a timeout (a hung CDN costs one budget, not two)', async () => {
    const timeout = new DOMException(
      'The operation timed out.',
      'TimeoutError',
    );
    // Same shape the integration spec rejects with: a host-realm DOMException
    // that fails `instanceof Error` here, exactly as it does through the app.
    const { stub, request } = http(timeout, png());
    expect(await fetchDiscordAvatar(stub, URL_OK)).toEqual({ kind: 'failed' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not retry a plain Error named TimeoutError either', async () => {
    const timeout = Object.assign(new Error('timed out'), {
      name: 'TimeoutError',
    });
    const { stub, request } = http(timeout, png());
    expect(await fetchDiscordAvatar(stub, URL_OK)).toEqual({ kind: 'failed' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails after two network errors', async () => {
    const { stub, request } = http(new Error('a'), new Error('b'));
    expect(await fetchDiscordAvatar(stub, URL_OK)).toEqual({ kind: 'failed' });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('fails a non-200 status without a retry', async () => {
    const { stub, request } = http(png(503));
    expect(await fetchDiscordAvatar(stub, URL_OK)).toEqual({ kind: 'failed' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refuses a declared or streamed body over 1 MiB', async () => {
    const big = Buffer.alloc(DISCORD_AVATAR_MAX_BYTES + 1);
    const declared = png(200, {
      'content-length': String(DISCORD_AVATAR_MAX_BYTES + 1),
    });
    const streamed = new Response(big, {
      headers: { 'content-type': 'image/png' },
    });
    expect(await fetchDiscordAvatar(http(declared).stub, URL_OK)).toEqual({
      kind: 'failed',
    });
    expect(await fetchDiscordAvatar(http(streamed).stub, URL_OK)).toEqual({
      kind: 'failed',
    });
  });
});
