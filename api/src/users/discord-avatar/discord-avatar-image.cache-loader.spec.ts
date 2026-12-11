import type Redis from 'ioredis';
import sharp from 'sharp';
import { createRedisMock } from '../../common/testing/redis-mock';
import { solidPng } from '../../hub-media/hub-media.testing';
import {
  AVATAR_BYTES_TTL_S,
  CachedDiscordAvatarImageLoader,
  avatarCacheKey,
} from './discord-avatar-image.cache-loader';
import type { DiscordAvatarImageRequest } from './discord-avatar-image.loader';

const REQ: DiscordAvatarImageRequest = {
  kind: 'u',
  key: '42',
  ver: 'abcdef012345',
  size: 64,
  upstreamUrl:
    'https://cdn.discordapp.com/avatars/123456789012345678/0123456789abcdef0123456789abcdef.png?size=64',
};

let request: jest.Mock;
let redis: ReturnType<typeof createRedisMock>['client'];
let loader: CachedDiscordAvatarImageLoader;

const image = async (type = 'image/png') =>
  new Response(new Uint8Array(await solidPng(128, 128)), {
    headers: { 'content-type': type },
  });

beforeEach(() => {
  request = jest.fn();
  redis = createRedisMock().client;
  loader = new CachedDiscordAvatarImageLoader(redis as unknown as Redis, {
    request,
  });
});

describe('CachedDiscordAvatarImageLoader (ROK-2420 D1 cache)', () => {
  it('re-encodes to a size² webp and caches it under the server-derived key', async () => {
    request.mockResolvedValueOnce(await image());
    const out = await loader.load(REQ);
    if (out.status !== 'ok') throw new Error(`expected ok, got ${out.status}`);
    const meta = await sharp(out.bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 64, 64]);
    expect(avatarCacheKey(REQ)).toBe('discord-avatar:v1:u:42:abcdef012345:64');
    expect(await redis.get(avatarCacheKey(REQ))).toBe(
      out.bytes.toString('base64'),
    );
    expect(await redis.ttl(avatarCacheKey(REQ))).toBeGreaterThan(
      AVATAR_BYTES_TTL_S - 5,
    );
  });

  it('serves the second request from Redis without calling upstream', async () => {
    request.mockResolvedValueOnce(await image());
    const first = await loader.load(REQ);
    const second = await loader.load(REQ);
    expect(second).toEqual(first);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('single-flights concurrent first requests', async () => {
    request.mockResolvedValueOnce(await image());
    const all = await Promise.all([loader.load(REQ), loader.load(REQ)]);
    expect(all.map((r) => r.status)).toEqual(['ok', 'ok']);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('negative-caches a Discord 404 for an hour', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await loader.load(REQ)).toEqual({ status: 'not_found' });
    expect(await loader.load(REQ)).toEqual({ status: 'not_found' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(await redis.ttl(`${avatarCacheKey(REQ)}:neg`)).toBeGreaterThan(3500);
  });

  it.each([
    ['a disallowed content-type', () => image('text/html')],
    ['a content-type that disagrees with the bytes', () => image('image/gif')],
    [
      'non-image magic bytes',
      () =>
        Promise.resolve(
          new Response('<svg/>', { headers: { 'content-type': 'image/png' } }),
        ),
    ],
    ['a 503', () => Promise.resolve(new Response(null, { status: 503 }))],
  ])('answers %s with upstream_error and caches nothing', async (_n, make) => {
    request.mockResolvedValueOnce(await make());
    expect(await loader.load(REQ)).toEqual({ status: 'upstream_error' });
    expect(await redis.exists(avatarCacheKey(REQ))).toBe(0);
    expect(await redis.exists(`${avatarCacheKey(REQ)}:neg`)).toBe(0);
  });
});
