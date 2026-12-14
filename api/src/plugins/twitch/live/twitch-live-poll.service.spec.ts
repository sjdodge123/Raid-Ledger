import type { EventEmitter2 } from '@nestjs/event-emitter';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type Redis from 'ioredis';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../../drizzle/schema';
import { userStreamLinks } from '../../../drizzle/schema';
import { Logger } from '@nestjs/common';
import {
  COMPARE_AND_DELETE_LUA,
  SET_IF_LEASE_HELD_LUA,
} from '../../../common/redis-lease';
import {
  createDrizzleMock,
  type MockDb,
} from '../../../common/testing/drizzle-mock';
import { must } from '../../../common/testing/narrow';
import type { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import type { TwitchAppTokenService } from './twitch-app-token.service';
import { TwitchLivePollService } from './twitch-live-poll.service';
import { TWITCH_LIVE_KEY, TWITCH_LIVE_LOCK_KEY } from './twitch-live.constants';
import {
  TWITCH_STREAM_EVENTS,
  type TwitchLiveSnapshot,
} from './twitch-live.types';

/** Ordered log of side effects, so "events after SET" is checkable. */
type Log = string[];

/**
 * `stealBeforeSnapshotWrite` models ROK-2425's race: tick B's `SET NX` on the
 * lock reaches Redis just before our snapshot write does. A plain SET still
 * lands (that is Redis); the fenced script sees tick B's lock and writes nothing.
 */
function fakeRedis(
  log: Log,
  store: Map<string, string>,
  stealBeforeSnapshotWrite = false,
) {
  const steal = (k: string) => {
    if (stealBeforeSnapshotWrite && k === TWITCH_LIVE_KEY) {
      store.set(TWITCH_LIVE_LOCK_KEY, 'tick-b');
    }
  };
  return {
    get: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
    set: jest.fn((k: string, v: string, ...args: (string | number)[]) => {
      if (args.includes('NX') && store.has(k)) return Promise.resolve(null);
      steal(k);
      store.set(k, v);
      log.push(`SET ${k} ${args.join(' ')}`);
      return Promise.resolve('OK');
    }),
    del: jest.fn((k: string) => {
      store.delete(k);
      log.push(`DEL ${k}`);
      return Promise.resolve(1);
    }),
    /** Only the two lease scripts the service sends; anything else is a test bug. */
    eval: jest.fn((script: string, n: number, ...a: (string | number)[]) => {
      const [k = '', b = '', c = '', v = '', ex = ''] = a.map(String);
      if (script === SET_IF_LEASE_HELD_LUA && n === 2) {
        steal(b);
        if (store.get(k) !== c) return Promise.resolve([0]);
        const prev = store.get(b) ?? null;
        store.set(b, v);
        log.push(`SET ${b} EX ${ex}`);
        return Promise.resolve([1, prev]);
      }
      if (script !== COMPARE_AND_DELETE_LUA || n !== 1) {
        return Promise.reject(new Error('fakeRedis: unexpected script'));
      }
      if (store.get(k) !== b) return Promise.resolve(0);
      store.delete(k);
      log.push(`DEL ${k}`);
      return Promise.resolve(1);
    }),
  };
}

function helixStream(userId: string, login: string, id: string) {
  return {
    id,
    user_id: userId,
    user_login: login,
    user_name: login.toUpperCase(),
    game_id: '512710',
    game_name: 'Valheim',
    title: 'Raid night',
    type: 'live',
    started_at: '2026-12-05T10:00:00Z',
  };
}

const rowA = { id: 11, userId: 1, handle: 'alpha', twitchUserId: null };
const rowB = { id: 12, userId: 2, handle: 'bravo', twitchUserId: '222' };

function setup(
  opts: { active?: boolean; creds?: boolean; steal?: boolean } = {},
) {
  const log: Log = [];
  const store = new Map<string, string>();
  const redis = fakeRedis(log, store, opts.steal ?? false);
  const db: MockDb = createDrizzleMock();
  const registry = { isActive: jest.fn(() => opts.active ?? true) };
  const tokens = {
    hasCredentials: jest.fn(() => Promise.resolve(opts.creds ?? true)),
    getAuth: jest.fn(() => Promise.resolve({ clientId: 'cid', token: 'tok' })),
    invalidate: jest.fn(),
  };
  const events = {
    emit: jest.fn((name: string, payload: { userId: number }) => {
      log.push(`EMIT ${name} ${payload.userId}`);
      return true;
    }),
  };
  const svc = new TwitchLivePollService(
    db as unknown as PostgresJsDatabase<typeof schema>,
    redis as unknown as Redis,
    registry as unknown as PluginRegistryService,
    tokens as unknown as TwitchAppTokenService,
    events as unknown as EventEmitter2,
  );
  return { svc, log, store, redis, db, registry, tokens, events };
}

function seedPrev(store: Map<string, string>, snapshot: TwitchLiveSnapshot) {
  store.set(TWITCH_LIVE_KEY, JSON.stringify(snapshot));
}

const prevA: TwitchLiveSnapshot = {
  at: '2026-12-05T09:58:00Z',
  entries: [
    {
      userId: 1,
      twitchUserId: '111',
      login: 'alpha',
      displayName: 'ALPHA',
      streamId: 'old',
      startedAt: '2026-12-05T09:00:00Z',
    },
  ],
};

describe('ROK-2410 TwitchLivePollService.runTick', () => {
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchSpy.mockRestore());

  it('gate 1 — plugin inactive: checked first, no credential check, no fetch, key deleted, no events', async () => {
    const t = setup({ active: false, creds: false });
    seedPrev(t.store, prevA);
    t.store.set(TWITCH_LIVE_LOCK_KEY, 'someone-else');
    const out = await t.svc.runTick();
    expect(out).toEqual({ status: 'inactive' });
    expect(t.tokens.hasCredentials).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(t.store.has(TWITCH_LIVE_KEY)).toBe(false);
    expect(t.events.emit).not.toHaveBeenCalled();
  });

  it('gate 2 — no credentials: checked before the lock, no fetch, key deleted, no events', async () => {
    const t = setup({ creds: false });
    seedPrev(t.store, prevA);
    t.store.set(TWITCH_LIVE_LOCK_KEY, 'someone-else');
    const out = await t.svc.runTick();
    expect(out).toEqual({ status: 'no-credentials' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(t.store.has(TWITCH_LIVE_KEY)).toBe(false);
    expect(t.events.emit).not.toHaveBeenCalled();
  });

  it('gate 3 — lock held: no-op, previous key kept, lock not stolen', async () => {
    const t = setup();
    seedPrev(t.store, prevA);
    t.store.set(TWITCH_LIVE_LOCK_KEY, 'someone-else');
    const out = await t.svc.runTick();
    expect(out).toEqual({ status: 'locked' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(t.store.get(TWITCH_LIVE_KEY)).toBe(JSON.stringify(prevA));
    expect(t.store.get(TWITCH_LIVE_LOCK_KEY)).toBe('someone-else');
    expect(t.events.emit).not.toHaveBeenCalled();
  });

  it('a batch fails → no SET, no events, previous key kept, lock released', async () => {
    const t = setup();
    seedPrev(t.store, prevA);
    t.db.where.mockResolvedValueOnce([rowA]);
    fetchSpy.mockResolvedValue(new Response('', { status: 500 }));
    const out = await t.svc.runTick();
    expect(out).toEqual({ status: 'failed' });
    expect(t.log.filter((l) => l.startsWith(`SET ${TWITCH_LIVE_KEY}`))).toEqual(
      [],
    );
    expect(t.store.get(TWITCH_LIVE_KEY)).toBe(JSON.stringify(prevA));
    expect(t.events.emit).not.toHaveBeenCalled();
    expect(t.store.has(TWITCH_LIVE_LOCK_KEY)).toBe(false);
  });

  it('lock re-taken by another tick mid-poll → release leaves that lock in place', async () => {
    const t = setup();
    t.db.where.mockImplementationOnce(() => {
      // Our 110 s lease expired and tick B took the key with SET NX.
      t.store.set(TWITCH_LIVE_LOCK_KEY, 'tick-b');
      return Promise.resolve([]);
    });
    await t.svc.runTick();
    expect(t.store.get(TWITCH_LIVE_LOCK_KEY)).toBe('tick-b');
    expect(t.redis.eval).toHaveBeenCalledWith(
      COMPARE_AND_DELETE_LUA,
      1,
      TWITCH_LIVE_LOCK_KEY,
      expect.any(String),
    );
    expect(t.redis.del).not.toHaveBeenCalledWith(TWITCH_LIVE_LOCK_KEY);
  });

  it('lock lost while Helix is in flight → locked, snapshot unchanged, no events, other lock kept', async () => {
    const t = setup();
    seedPrev(t.store, prevA);
    t.db.where.mockResolvedValueOnce([rowA, rowB]);
    fetchSpy.mockImplementation(() => {
      // The fetch outlived our 110 s lease and tick B took the lock.
      t.store.set(TWITCH_LIVE_LOCK_KEY, 'tick-b');
      return Promise.resolve(
        new Response(
          JSON.stringify({ data: [helixStream('222', 'bravo', 'sB')] }),
          { status: 200 },
        ),
      );
    });
    const out = await t.svc.runTick();
    expect(fetchSpy).toHaveBeenCalled();
    expect(out).toEqual({ status: 'locked' });
    expect(t.store.get(TWITCH_LIVE_KEY)).toBe(JSON.stringify(prevA));
    expect(t.log.filter((l) => l.startsWith(`SET ${TWITCH_LIVE_KEY}`))).toEqual(
      [],
    );
    expect(t.events.emit).not.toHaveBeenCalled();
    expect(t.db.update).not.toHaveBeenCalled();
    expect(t.store.get(TWITCH_LIVE_LOCK_KEY)).toBe('tick-b');
  });

  it('success → SET with EX 300, then events (offline old stream, live new ones)', async () => {
    const t = setup();
    seedPrev(t.store, prevA);
    t.db.where.mockResolvedValueOnce([rowA, rowB]);
    fetchSpy.mockImplementation((url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: url.includes('user_id=')
              ? [helixStream('222', 'bravo', 'sB')]
              : [helixStream('111', 'Alpha', 'sA')],
          }),
          { status: 200 },
        ),
      ),
    );
    const out = await t.svc.runTick(new Date('2026-12-05T10:02:00Z'));
    expect(out).toEqual({ status: 'ran', live: 2, transitions: 3 });
    expect(t.log.filter((l) => !l.includes(TWITCH_LIVE_LOCK_KEY))).toEqual([
      `SET ${TWITCH_LIVE_KEY} EX 300`,
      `EMIT ${TWITCH_STREAM_EVENTS.WENT_OFFLINE} 1`,
      `EMIT ${TWITCH_STREAM_EVENTS.WENT_LIVE} 1`,
      `EMIT ${TWITCH_STREAM_EVENTS.WENT_LIVE} 2`,
    ]);
    expect(t.events.emit).toHaveBeenCalledWith(TWITCH_STREAM_EVENTS.WENT_LIVE, {
      userId: 2,
      twitchUserId: '222',
      login: 'bravo',
      displayName: 'BRAVO',
      streamId: 'sB',
      startedAt: '2026-12-05T10:00:00Z',
      title: 'Raid night',
      gameName: 'Valheim',
      gameId: '512710',
      verified: true,
    });
    const stored = await t.svc.getLiveSnapshot();
    expect(stored?.entries.map((e) => e.userId)).toEqual([1, 2]);
    expect(stored?.at).toBe('2026-12-05T10:02:00.000Z');
  });

  it('a throwing listener does not fail the tick', async () => {
    const t = setup();
    t.db.where.mockResolvedValueOnce([rowA]);
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ data: [helixStream('111', 'alpha', 'sA')] }),
        { status: 200 },
      ),
    );
    t.events.emit.mockImplementation(() => {
      throw new Error('listener boom');
    });
    await expect(t.svc.runTick()).resolves.toEqual({
      status: 'ran',
      live: 1,
      transitions: 1,
    });
  });

  it('no Twitch links → no Helix call, previous live users go offline', async () => {
    const t = setup();
    seedPrev(t.store, prevA);
    t.db.where.mockResolvedValueOnce([]);
    const out = await t.svc.runTick();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(out).toEqual({ status: 'ran', live: 0, transitions: 1 });
    expect(t.events.emit).toHaveBeenCalledWith(
      TWITCH_STREAM_EVENTS.WENT_OFFLINE,
      expect.objectContaining({ userId: 1, streamId: 'old' }),
    );
  });

  it('a verified rename updates only the row still holding the matched Twitch id (ROK-2411)', async () => {
    const t = setup();
    t.db.where.mockResolvedValueOnce([{ ...rowB, handle: 'oldbravo' }]);
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ data: [helixStream('222', 'bravo', 'sB')] }),
        { status: 200 },
      ),
    );
    await t.svc.runTick();
    expect(t.db.set).toHaveBeenCalledWith(
      expect.objectContaining({ handle: 'bravo' }),
    );
    expect(t.db.update).toHaveBeenCalledWith(userStreamLinks);
    // The rename's WHERE is the first `.where` issued after its `.set`, not
    // a fixed call index (the load query's `.where` comes before it).
    const setAt = must(t.db.set.mock.invocationCallOrder[0], 'rename set');
    const whereIdx = t.db.where.mock.invocationCallOrder.findIndex(
      (order) => order > setAt,
    );
    const whereCall = must(t.db.where.mock.calls[whereIdx], 'rename where');
    const where = whereCall[0] as SQL;
    const { sql, params } = new PgDialect().sqlToQuery(where);
    expect({ sql, params }).toEqual({
      sql: '("user_stream_links"."id" = $1 and "user_stream_links"."twitch_user_id" = $2)',
      params: [12, '222'],
    });
  });

  it('a failing rename update never fails the tick (ROK-2411)', async () => {
    const t = setup();
    t.db.where.mockResolvedValueOnce([{ ...rowB, handle: 'oldbravo' }]);
    t.db.set.mockImplementationOnce(() => {
      throw new Error('rename boom');
    });
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ data: [helixStream('222', 'bravo', 'sB')] }),
        { status: 200 },
      ),
    );
    await expect(t.svc.runTick()).resolves.toEqual({
      status: 'ran',
      live: 1,
      transitions: 1,
    });
    expect(t.events.emit).toHaveBeenCalledWith(
      TWITCH_STREAM_EVENTS.WENT_LIVE,
      expect.objectContaining({ userId: 2, login: 'bravo' }),
    );
  });

  it('deactivated and banned users are not loaded (query filters on both)', async () => {
    const t = setup();
    t.db.where.mockResolvedValueOnce([]);
    await t.svc.runTick();
    const where: SQL = must(t.db.where.mock.calls[0], 'where call')[0];
    const { sql } = new PgDialect().sqlToQuery(where);
    expect(sql).toContain('"users"."deactivated_at" is null');
    expect(sql).toContain('"users"."banned_at" is null');
    expect(sql).toContain('"user_stream_links"."platform" = $1');
  });
});

/** Helix answers "bravo is live" for every request. */
function mockHelixBravoLive(): jest.SpyInstance {
  const body = JSON.stringify({ data: [helixStream('222', 'bravo', 'sB')] });
  return jest
    .spyOn(global, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(new Response(body, { status: 200 })),
    );
}

describe('ROK-2425 the publish is fenced on the lock in one script', () => {
  let fetchSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    fetchSpy = mockHelixBravoLive();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('lock still ours → the fenced EVAL writes the snapshot, then events fire', async () => {
    const t = setup();
    t.db.where.mockResolvedValueOnce([rowB]);
    const out = await t.svc.runTick(new Date('2026-12-07T10:00:00Z'));
    expect(out).toEqual({ status: 'ran', live: 1, transitions: 1 });
    const token = must(t.redis.set.mock.calls[0], 'lock SET NX')[1];
    expect(t.redis.eval).toHaveBeenCalledWith(
      SET_IF_LEASE_HELD_LUA,
      2,
      TWITCH_LIVE_LOCK_KEY,
      TWITCH_LIVE_KEY,
      token,
      expect.any(String),
      300,
    );
    expect(t.redis.set).not.toHaveBeenCalledWith(
      TWITCH_LIVE_KEY,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    const stored = await t.svc.getLiveSnapshot();
    expect(stored?.at).toBe('2026-12-07T10:00:00.000Z');
    expect(t.log.filter((l) => !l.includes(TWITCH_LIVE_LOCK_KEY))).toEqual([
      `SET ${TWITCH_LIVE_KEY} EX 300`,
      `EMIT ${TWITCH_STREAM_EVENTS.WENT_LIVE} 2`,
    ]);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("lock lost in the publish round trip (tick B's SET NX lands first) → nothing written, nothing emitted, warn logged", async () => {
    const t = setup({ steal: true });
    seedPrev(t.store, prevA);
    t.db.where.mockResolvedValueOnce([rowB]);
    const out = await t.svc.runTick();
    expect(out).toEqual({ status: 'locked' });
    expect(t.store.get(TWITCH_LIVE_KEY)).toBe(JSON.stringify(prevA));
    expect(t.log.filter((l) => l.startsWith(`SET ${TWITCH_LIVE_KEY}`))).toEqual(
      [],
    );
    expect(t.events.emit).not.toHaveBeenCalled();
    expect(t.db.update).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'Twitch live poll lost its lock during the Helix fetch; not publishing',
    );
    expect(t.store.get(TWITCH_LIVE_LOCK_KEY)).toBe('tick-b');
  });
});
