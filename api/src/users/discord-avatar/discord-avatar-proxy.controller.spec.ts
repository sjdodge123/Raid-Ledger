import type { Response } from 'express';
import {
  AVATAR_CACHE_IMMUTABLE,
  AVATAR_CACHE_STALE_VER,
  DiscordAvatarProxyController,
} from './discord-avatar-proxy.controller';
import type { DiscordAvatarSourceService } from './discord-avatar-source.service';
import { avatarVersion, signedAvatarPath } from './discord-avatar.url';

const SNOWFLAKE = '123456789012345678';
const HASH = '0123456789abcdef0123456789abcdef';
const VER = avatarVersion(HASH);
const WEBP = Buffer.from('RIFF0000WEBPVP8 fake');

interface Sent {
  status: number;
  headers: Record<string, string>;
  body: Buffer | undefined;
}

/** Minimal express Response double recording what the controller sends. */
function fakeRes(): { res: Response; sent: Sent } {
  const sent: Sent = { status: 0, headers: {}, body: undefined };
  const res = {
    status(code: number) {
      sent.status = code;
      return res;
    },
    set(k: string | Record<string, string>, v?: string) {
      if (typeof k === 'string') sent.headers[k] = v ?? '';
      else Object.assign(sent.headers, k);
      return res;
    },
    end(body?: Buffer) {
      sent.body = body;
      return res;
    },
  };
  return { res: res as unknown as Response, sent };
}

type Q = string | string[] | undefined;
interface Call {
  kind: string;
  key: string;
  ver: string;
  size: Q;
  e: Q;
  sig: Q;
}

/** A request exactly as a minted path would produce it. */
function minted(kind: 'u' | 'r', key: string, now = new Date()): Call {
  const url = new URL(signedAvatarPath(kind, key, VER, { now }), 'http://x');
  const [, , k, id, ver] = url.pathname.split('/');
  const q = (n: string) => url.searchParams.get(n) ?? undefined;
  return {
    kind: k ?? '',
    key: id ?? '',
    ver: ver ?? '',
    size: q('size'),
    e: q('e'),
    sig: q('sig'),
  };
}

let resolve: jest.Mock;
let load: jest.Mock;
let controller: DiscordAvatarProxyController;

beforeEach(() => {
  process.env.JWT_SECRET = 'unit-test-secret-for-avatar-signing';
  resolve = jest
    .fn()
    .mockResolvedValue({ discordId: SNOWFLAKE, hash: HASH, ver: VER });
  load = jest.fn().mockResolvedValue({ status: 'ok', bytes: WEBP });
  controller = new DiscordAvatarProxyController(
    { resolve } as unknown as DiscordAvatarSourceService,
    { load },
  );
});

async function call(c: Call): Promise<Sent> {
  const { res, sent } = fakeRes();
  await controller.avatar(c.kind, c.key, c.ver, c.size, c.e, c.sig, res);
  return sent;
}

describe('DiscordAvatarProxyController (ROK-2420 D1)', () => {
  it('serves webp bytes, immutable, with no upstream-revealing header', async () => {
    const sent = await call(minted('u', '42'));
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual(WEBP);
    expect(sent.headers).toEqual({
      'Content-Type': 'image/webp',
      'Content-Length': String(WEBP.length),
      'Cache-Control': AVATAR_CACHE_IMMUTABLE,
    });
  });

  it('hands the loader an upstream URL built from the stored row only', async () => {
    await call({ ...minted('u', '42'), size: '128' });
    expect(resolve).toHaveBeenCalledWith('u', '42');
    expect(load).toHaveBeenCalledWith({
      kind: 'u',
      key: '42',
      ver: VER,
      size: 128,
      upstreamUrl: `https://cdn.discordapp.com/avatars/${SNOWFLAKE}/${HASH}.png?size=128`,
    });
  });

  it('serves the current image for a stale ver with a short, non-immutable max-age', async () => {
    const newHash = 'fedcba9876543210fedcba9876543210';
    resolve.mockResolvedValue({
      discordId: SNOWFLAKE,
      hash: newHash,
      ver: avatarVersion(newHash),
    });
    const sent = await call(minted('u', '42'));
    expect(sent.status).toBe(200);
    expect(sent.headers['Cache-Control']).toBe(AVATAR_CACHE_STALE_VER);
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ ver: avatarVersion(newHash) }),
    );
  });
});

describe('DiscordAvatarProxyController refusals (ROK-2420 D5 AC2)', () => {
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000 - 1000);
  const refusedBeforeIo: [string, () => Call][] = [
    [
      'a tampered signature',
      () => ({ ...minted('u', '42'), sig: 'A'.repeat(43) }),
    ],
    ['a missing signature', () => ({ ...minted('u', '42'), sig: undefined })],
    [
      'a repeated sig param',
      () => {
        const m = minted('u', '42');
        return { ...m, sig: [String(m.sig), String(m.sig)] };
      },
    ],
    ['an expired signature', () => minted('u', '42', twoDaysAgo)],
    [
      'another user id under the same signature',
      () => ({ ...minted('u', '42'), key: '43' }),
    ],
    ['an unknown kind', () => ({ ...minted('u', '42'), kind: 'signup' })],
    ['a malformed user id', () => ({ ...minted('u', '42'), key: '42abc' })],
    ['a malformed ver', () => ({ ...minted('u', '42'), ver: 'XYZ' })],
    ['a malformed expiry', () => ({ ...minted('u', '42'), e: '12' })],
  ];

  it.each(refusedBeforeIo)(
    'answers %s with the same empty no-store 404, before any lookup',
    async (_l, make) => {
      const sent = await call(make());
      expect(sent).toEqual({
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
        body: undefined,
      });
      expect(resolve).not.toHaveBeenCalled();
      expect(load).not.toHaveBeenCalled();
    },
  );
});

describe('DiscordAvatarProxyController refusals after the signature (ROK-2420 D5 AC2)', () => {
  it('answers an unknown user with the same empty 404 as a bad signature', async () => {
    resolve.mockResolvedValue(null);
    const sent = await call(minted('u', '42'));
    expect(sent).toEqual({
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
      body: undefined,
    });
    expect(load).not.toHaveBeenCalled();
  });

  it('answers an upstream failure with an empty 502', async () => {
    load.mockResolvedValue({ status: 'upstream_error' });
    const sent = await call(minted('u', '42'));
    expect(sent).toEqual({
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
      body: undefined,
    });
  });

  it('answers an unavailable image with an empty 404', async () => {
    load.mockResolvedValue({ status: 'not_found' });
    const sent = await call(minted('r', 'A'.repeat(22)));
    expect(sent).toEqual({
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
      body: undefined,
    });
  });

  it.each([['100'], ['0'], [['64', '64']]])(
    'refuses size %p with an empty 400 before any lookup',
    async (size) => {
      const sent = await call({ ...minted('u', '42'), size });
      expect(sent).toEqual({
        status: 400,
        headers: { 'Cache-Control': 'no-store' },
        body: undefined,
      });
      expect(resolve).not.toHaveBeenCalled();
    },
  );
});
