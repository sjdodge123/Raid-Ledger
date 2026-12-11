import type Redis from 'ioredis';
import { DiscordAvatarRefStore } from './discord-avatar-ref.store';
import { verifyAvatarSignature } from './discord-avatar.signer';
import { avatarVersion } from './discord-avatar.url';

const SNOWFLAKE = '123456789012345678';
const HASH = '0123456789abcdef0123456789abcdef';
const now = new Date('2026-12-11T10:00:00Z');

/** In-memory stand-in for the ioredis get/set subset the store uses. */
function fakeRedis() {
  const data = new Map<string, string>();
  const ttls = new Map<string, number>();
  const redis = {
    get: jest.fn((k: string) => Promise.resolve(data.get(k) ?? null)),
    set: jest.fn((k: string, v: string, _ex: 'EX', ttl: number, nx?: 'NX') => {
      if (nx && data.has(k)) return Promise.resolve(null);
      data.set(k, v);
      ttls.set(k, ttl);
      return Promise.resolve('OK');
    }),
    del: jest.fn((k: string) => Promise.resolve(data.delete(k) ? 1 : 0)),
  };
  return { redis: redis as unknown as Redis, data, ttls };
}

function refOf(path: string | null) {
  const url = new URL(path ?? '/', 'http://x');
  const [, , kind, ref, ver] = url.pathname.split('/');
  return { kind, ref: ref ?? '', ver: ver ?? '', q: url.searchParams };
}

describe('DiscordAvatarRefStore (ROK-2420 W6)', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'unit-test-secret-for-avatar-signing';
  });

  it('mints a signed r/ path whose ref resolves back to the pair and expires with the URL', async () => {
    const { redis, data, ttls } = fakeRedis();
    const store = new DiscordAvatarRefStore(redis);
    const path = await store.mint(SNOWFLAKE, HASH, { now });
    expect(path).not.toContain(SNOWFLAKE);
    const p = refOf(path);
    expect(p.kind).toBe('r');
    expect(p.ref).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(p.ver).toBe(avatarVersion(HASH));
    const e = Number(p.q.get('e'));
    const scope = { kind: 'r', key: p.ref, ver: p.ver, e };
    expect(verifyAvatarSignature(scope, p.q.get('sig') ?? '', now)).toBe(true);
    expect(await store.get(p.ref)).toEqual({
      discordId: SNOWFLAKE,
      hash: HASH,
    });
    expect(ttls.get(`discord-avatar:v1:ref:${p.ref}`)).toBe(
      e - now.getTime() / 1000,
    );
    expect(data.size).toBe(2);
  });

  it('reuses the same ref for the same pair on the same UTC day', async () => {
    const { redis } = fakeRedis();
    const store = new DiscordAvatarRefStore(redis);
    const a = await store.mint(SNOWFLAKE, HASH, { now });
    const b = await store.mint(SNOWFLAKE, HASH, {
      now: new Date('2026-12-11T22:00:00Z'),
    });
    expect(b).toBe(a);
  });

  it('reuses the same ref on a second mint and leaves no orphan ref behind', async () => {
    const { redis, data } = fakeRedis();
    const store = new DiscordAvatarRefStore(redis);
    await store.mint(SNOWFLAKE, HASH, { now });
    await store.mint(SNOWFLAKE, HASH, { now });
    expect(data.size).toBe(2);
  });

  it('writes the ref before the day index', async () => {
    const { redis } = fakeRedis();
    await new DiscordAvatarRefStore(redis).mint(SNOWFLAKE, HASH, { now });
    const keys = (redis.set as jest.Mock).mock.calls.map((c) => String(c[0]));
    expect(keys[0]).toMatch(/^discord-avatar:v1:ref:/);
    expect(keys[1]).toMatch(/^discord-avatar:v1:ref-of:/);
  });

  it('leaves no index pointing at a missing ref when the ref write fails', async () => {
    const { redis, data } = fakeRedis();
    (redis.set as jest.Mock).mockRejectedValueOnce(new Error('redis down'));
    const store = new DiscordAvatarRefStore(redis);
    await expect(store.mint(SNOWFLAKE, HASH, { now })).rejects.toThrow(
      'redis down',
    );
    expect([...data.keys()]).toEqual([]);
    const p = refOf(await store.mint(SNOWFLAKE, HASH, { now }));
    expect(await store.get(p.ref)).toEqual({
      discordId: SNOWFLAKE,
      hash: HASH,
    });
  });

  it.each([
    ['a placeholder id', 'local:bob', HASH],
    ['no hash', SNOWFLAKE, null],
    ['a non-hash avatar', SNOWFLAKE, 'https://example.com/a.png'],
  ])('mints nothing for %s', async (_l, id, hash) => {
    const { redis } = fakeRedis();
    const store = new DiscordAvatarRefStore(redis);
    expect(await store.mint(id, hash, { now })).toBeNull();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown ref', undefined],
    ['corrupt JSON', '{not json'],
    [
      'a stored pair that fails validation',
      JSON.stringify({ discordId: 'x', hash: HASH }),
    ],
  ])('get returns null for %s', async (_l, stored) => {
    const { redis, data } = fakeRedis();
    if (stored !== undefined)
      data.set(`discord-avatar:v1:ref:${'A'.repeat(22)}`, stored);
    expect(
      await new DiscordAvatarRefStore(redis).get('A'.repeat(22)),
    ).toBeNull();
  });
});
