/**
 * ROK-2420 S1 — the Discord avatar proxy over HTTP against a real database
 * and the test Redis: D5 AC1–AC6 and AC13. Discord is never called — the
 * `DISCORD_AVATAR_HTTP` seam is spied and answers with a local PNG.
 */
import { createHmac } from 'node:crypto';
import { solidPng } from '../../hub-media/hub-media.testing';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import {
  truncateAllTables,
  waitFor,
} from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';
import { RATE_LIMIT_TIERS } from '../../throttler/rate-limit.decorator';
import { DiscordAvatarProxyController } from './discord-avatar-proxy.controller';
import { DiscordAvatarRefStore } from './discord-avatar-ref.store';
import {
  DISCORD_AVATAR_IMAGE_LOADER,
  type DiscordAvatarImageLoader,
} from './discord-avatar-image.loader';
import {
  DISCORD_AVATAR_HTTP,
  DISCORD_AVATAR_MAX_BYTES,
  type DiscordAvatarHttp,
} from './discord-avatar-fetch';
import {
  avatarVersion,
  memberDiscordAvatarUrl,
  signedAvatarPath,
} from './discord-avatar.url';

const SNOWFLAKE = '123456789012345678';
const HASH = '0123456789abcdef0123456789abcdef';
const NEW_HASH = 'fedcba9876543210fedcba9876543210';
const EMPTY_404 = { status: 404, cache: 'no-store', length: 0 };

let testApp: TestApp;
let request: jest.SpyInstance<Promise<Response>, [URL, RequestInit]>;
let png: Buffer;

const pngResponse = () =>
  new Response(new Uint8Array(png), {
    headers: { 'content-type': 'image/png', etag: 'x' },
  });

async function makeUser(
  discordId: string,
  avatar: string | null,
): Promise<{ id: number; path: string }> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId, avatar, username: `u${discordId.slice(-6)}` })
      .returning({ id: schema.users.id }),
    'avatar user',
  );
  const ver = avatarVersion(avatar ?? HASH);
  return { id: u.id, path: signedAvatarPath('u', String(u.id), ver) };
}

const get = (path: string) =>
  testApp.request.get(path).buffer(true).responseType('blob');

async function shape(path: string) {
  const res = await get(path);
  return {
    status: res.status,
    cache: res.headers['cache-control'],
    length: Buffer.isBuffer(res.body) ? res.body.length : -1,
  };
}

beforeAll(async () => {
  testApp = await getTestApp();
  png = await solidPng(128, 128, 3);
});

beforeEach(() => {
  for (const key of [...testApp.redisMock.store.keys()]) {
    if (key.startsWith('discord-avatar:')) testApp.redisMock.store.delete(key);
  }
  const http = testApp.app.get<DiscordAvatarHttp>(DISCORD_AVATAR_HTTP);
  request = jest
    .spyOn(http, 'request')
    .mockImplementation(() => Promise.resolve(pngResponse()));
});

afterEach(async () => {
  request.mockRestore();
  await truncateAllTables(testApp.db);
});

describe('GET /discord-avatars (ROK-2420 D5)', () => {
  it('AC1: a valid signature serves webp, immutable, with no upstream header', async () => {
    const { path } = await makeUser(SNOWFLAKE, HASH);
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe(
      'private, max-age=86400, immutable',
    );
    for (const h of ['location', 'etag', 'content-disposition']) {
      expect(res.headers[h]).toBeUndefined();
    }
    expect(
      Buffer.from(res.body as Buffer)
        .subarray(8, 12)
        .toString(),
    ).toBe('WEBP');
  });

  it('AC3: the upstream URL comes from the row only, https cdn host, redirect error', async () => {
    const { id } = await makeUser(SNOWFLAKE, HASH);
    const path = memberDiscordAvatarUrl(
      { id, discordId: SNOWFLAKE, avatar: HASH },
      { size: 128 },
    );
    await get(`${path ?? ''}&host=evil.test&url=https://evil.test/x`);
    const [url, init] = request.mock.calls[0] ?? [];
    expect(url?.href).toBe(
      `https://cdn.discordapp.com/avatars/${SNOWFLAKE}/${HASH}.png?size=128`,
    );
    expect(init?.redirect).toBe('error');
  });

  it('AC2: bad, expired or missing signature → the same empty 404, no upstream call', async () => {
    const { id, path } = await makeUser(SNOWFLAKE, HASH);
    const ver = avatarVersion(HASH);
    const old = signedAvatarPath('u', String(id), ver, {
      now: new Date(Date.now() - 3 * 86_400_000),
    });
    const forged = createHmac('sha256', 'not-the-key')
      .update(`u:${id}:${ver}:1`)
      .digest('base64url');
    for (const p of [
      path.replace(/sig=[^&]+/, `sig=${forged}`),
      path.replace(/&sig=[^&]+/, ''),
      old,
      path.replace(`/u/${id}/`, `/u/${id + 1}/`),
    ]) {
      expect(await shape(p)).toEqual(EMPTY_404);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('AC2: unknown kind, malformed key or ver, unknown user → the same empty 404', async () => {
    const ver = avatarVersion(HASH);
    for (const p of [
      signedAvatarPath('u', '999999', ver),
      signedAvatarPath('u', '1', ver).replace('/u/', '/x/'),
      signedAvatarPath('u', 'abc', ver),
      signedAvatarPath('u', '1', 'NOTHEX'),
    ]) {
      expect(await shape(p)).toEqual(EMPTY_404);
    }
  });

  it.each([
    ['local:', `local:someone`, HASH],
    ['unlinked:', `unlinked:${SNOWFLAKE}`, HASH],
    ['no hash', SNOWFLAKE, null],
  ])('AC2: a %s row → empty 404', async (_n, discordId, avatar) => {
    const { path } = await makeUser(discordId, avatar);
    expect(await shape(path)).toEqual(EMPTY_404);
    expect(request).not.toHaveBeenCalled();
  });

  it('AC2: size outside 32/64/128 → empty 400', async () => {
    const { path } = await makeUser(SNOWFLAKE, HASH);
    expect(await shape(path.replace('size=64', 'size=100'))).toEqual({
      status: 400,
      cache: 'no-store',
      length: 0,
    });
  });

  it('AC2: a Discord 404 → empty 404, negative-cached', async () => {
    request.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 404 })),
    );
    const { path } = await makeUser(SNOWFLAKE, HASH);
    expect(await shape(path)).toEqual(EMPTY_404);
    expect(await shape(path)).toEqual(EMPTY_404);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      '> 1 MiB',
      () =>
        new Response(Buffer.alloc(DISCORD_AVATAR_MAX_BYTES + 1), {
          headers: { 'content-type': 'image/png' },
        }),
    ],
    [
      'non-image bytes',
      () =>
        new Response('<svg/>', { headers: { 'content-type': 'image/png' } }),
    ],
    [
      'a disallowed content-type',
      () =>
        new Response(new Uint8Array(png), {
          headers: { 'content-type': 'text/html' },
        }),
    ],
  ])('AC4: upstream %s → empty 502, nothing cached', async (_n, make) => {
    request.mockImplementation(() => Promise.resolve(make()));
    const { path } = await makeUser(SNOWFLAKE, HASH);
    expect(await shape(path)).toEqual({
      status: 502,
      cache: 'no-store',
      length: 0,
    });
    request.mockImplementation(() => Promise.resolve(pngResponse()));
    expect((await shape(path)).status).toBe(200);
  });

  it('AC4: a timeout → empty 502, not retried', async () => {
    request.mockImplementation(() =>
      Promise.reject(new DOMException('timed out', 'TimeoutError')),
    );
    const { path } = await makeUser(SNOWFLAKE, HASH);
    expect(await shape(path)).toEqual({
      status: 502,
      cache: 'no-store',
      length: 0,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('AC5: a repeat is served from Redis', async () => {
    const { path } = await makeUser(SNOWFLAKE, HASH);
    expect((await get(path)).status).toBe(200);
    expect((await get(path)).status).toBe(200);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('AC5: concurrent first requests share one upstream fetch (single-flight)', async () => {
    const { path } = await makeUser(SNOWFLAKE, HASH);
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    request.mockImplementation(() => gate.then(pngResponse));
    const loader = testApp.app.get<DiscordAvatarImageLoader>(
      DISCORD_AVATAR_IMAGE_LOADER,
    );
    const load = jest.spyOn(loader, 'load');
    try {
      const all = Promise.all([get(path), get(path), get(path)]);
      // All three are inside the loader while the upstream is still held.
      await waitFor(() => {
        expect(load).toHaveBeenCalledTimes(3);
        return Promise.resolve();
      });
      expect(request).toHaveBeenCalledTimes(1);
      release();
      expect((await all).map((r) => r.status)).toEqual([200, 200, 200]);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      release();
      load.mockRestore();
    }
  });

  it('AC6: a stale ver serves the current image with max-age=300', async () => {
    const { id } = await makeUser(SNOWFLAKE, NEW_HASH);
    const stale = signedAvatarPath('u', String(id), avatarVersion(HASH));
    const res = await get(stale);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, max-age=300');
    const [url] = request.mock.calls[0] ?? [];
    expect(url?.pathname).toBe(`/avatars/${SNOWFLAKE}/${NEW_HASH}.png`);
  });

  it('r/ kind: a minted ref serves the stored pair', async () => {
    const path = await testApp.app
      .get(DiscordAvatarRefStore)
      .mint(SNOWFLAKE, HASH, {});
    expect((await get(path ?? '/missing')).status).toBe(200);
    const [url] = request.mock.calls[0] ?? [];
    expect(url?.pathname).toBe(`/avatars/${SNOWFLAKE}/${HASH}.png`);
  });

  it('AC13: the route carries the avatar rate tier', () => {
    const handler = Object.getOwnPropertyDescriptor(
      DiscordAvatarProxyController.prototype,
      'avatar',
    )?.value as object;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(
      RATE_LIMIT_TIERS.avatar.limit,
    );
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(
      RATE_LIMIT_TIERS.avatar.ttl,
    );
  });
});
