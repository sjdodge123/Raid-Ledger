/**
 * In-memory Redis mock for integration tests.
 *
 * Extracted from test-app.ts (ROK-1058) so the file stays under the
 * 300-line ESLint cap and so a future redis-mock unit test can target this
 * module directly. The mock implements only the subset of ioredis methods
 * the codebase touches (set with NX, setex, del, incr, expire, ttl, pttl, exists,
 * keys with `*` glob, getdel, sadd/srem/smembers/pexpireat (ROK-2260), ping, quit, disconnect, duplicate, and an
 * `eval` that runs only the compare-and-delete lease release and the
 * fixed-window counter). The `store` Map
 * is exposed via the returned handle so `truncateAllTables` can purge
 * cross-suite keys (e.g. the `lineup-*` dedup claims) without round-tripping the client.
 *
 * ROK-1436: `set`/`setex`/`expire` now record an expiry so `ttl` reports
 * the real remaining seconds instead of a flat -1. The mock deliberately
 * does NOT evict on expiry — specs run in milliseconds and nothing waits
 * a key out, so lazy eviction would only add a clock-dependent flake
 * surface. `ttl` returns -2 for a missing key and -1 for one with no
 * expiry, matching Redis.
 */
import { COMPARE_AND_DELETE_LUA, INCR_FIXED_WINDOW_LUA } from '../redis-lease';
import { mockRedisHashes, mockRedisSets } from './redis-mock-sets';

/** True when the trailing ioredis args carry the given bare flag (NX/XX). */
function hasFlag(args: (string | number)[], flag: 'NX' | 'XX'): boolean {
  return args.some((a) => typeof a === 'string' && a.toUpperCase() === flag);
}

/**
 * Parses ioredis-style trailing `EX <seconds>` / `PX <millis>` tokens into
 * an absolute expiry timestamp. Returns null when no expiry was requested.
 */
function parseExpiryArgs(args: (string | number)[]): number | null {
  for (let i = 0; i < args.length - 1; i++) {
    const token = args[i];
    if (typeof token !== 'string') continue;
    const unit = token.toUpperCase();
    if (unit !== 'EX' && unit !== 'PX') continue;
    const amount = Number(args[i + 1]);
    if (!Number.isFinite(amount)) continue;
    return Date.now() + (unit === 'EX' ? amount * 1000 : amount);
  }
  return null;
}

/** Redis mock set with NX / XX + EX/PX support. */
function mockRedisSet(
  store: Map<string, string>,
  expiries: Map<string, number>,
) {
  return (key: string, value: string, ...args: (string | number)[]) => {
    if (hasFlag(args, 'NX') && store.has(key)) return Promise.resolve(null);
    if (hasFlag(args, 'XX') && !store.has(key)) return Promise.resolve(null);
    store.set(key, value);
    const expiresAt = parseExpiryArgs(args);
    // A plain SET clears any prior TTL, same as Redis.
    if (expiresAt === null) expiries.delete(key);
    else expiries.set(key, expiresAt);
    return Promise.resolve('OK');
  };
}

/** Remaining whole seconds, Redis-style: -2 = no key, -1 = no expiry. */
function mockRedisTtl(
  store: Map<string, string>,
  expiries: Map<string, number>,
  /** 1000 for `ttl` (seconds), 1 for `pttl` (ms, ROK-2390). */
  unitMs = 1000,
) {
  return (key: string) => {
    if (!store.has(key)) return Promise.resolve(-2);
    const expiresAt = expiries.get(key);
    if (expiresAt === undefined) return Promise.resolve(-1);
    return Promise.resolve(
      Math.max(0, Math.ceil((expiresAt - Date.now()) / unitMs)),
    );
  };
}

/** Redis mock glob-style key search. */
function mockRedisKeys(store: Map<string, string>) {
  return (pattern: string) => {
    if (pattern === '*') return Promise.resolve([...store.keys()]);
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('^' + escaped.replace(/\*/g, '.*') + '$');
    return Promise.resolve([...store.keys()].filter((k) => re.test(k)));
  };
}

/** Redis mock GETDEL: read and remove in one step (atomic, like Redis). */
function mockRedisGetdel(
  store: Map<string, string>,
  expiries: Map<string, number>,
) {
  return (key: string) => {
    const value = store.get(key) ?? null;
    store.delete(key);
    expiries.delete(key);
    return Promise.resolve(value);
  };
}

/** Redis mock del helper. */
function mockRedisDel(
  store: Map<string, string>,
  expiries: Map<string, number>,
) {
  return (...keys: string[]) => {
    let count = 0;
    for (const k of keys) {
      expiries.delete(k);
      if (store.delete(k)) count++;
    }
    return Promise.resolve(count);
  };
}

/** Redis mock incr helper. */
function mockRedisIncr(store: Map<string, string>) {
  return (key: string) => {
    const next = parseInt(store.get(key) ?? '0', 10) + 1;
    store.set(key, String(next));
    return Promise.resolve(next);
  };
}

/**
 * Redis mock EVAL: implements ONLY the scripts the codebase sends (today the
 * compare-and-delete lease release); anything else rejects loudly so a new
 * script cannot silently no-op in integration tests.
 */
function mockRedisEval(
  store: Map<string, string>,
  expiries: Map<string, number>,
) {
  return (script: string, numKeys: number, ...rest: (string | number)[]) => {
    const key = String(rest[0]);
    if (script === INCR_FIXED_WINDOW_LUA && numKeys === 1) {
      const next = parseInt(store.get(key) ?? '0', 10) + 1;
      store.set(key, String(next));
      if (!expiries.has(key)) {
        expiries.set(key, Date.now() + Number(rest[1]) * 1000);
      }
      return Promise.resolve(next);
    }
    if (script !== COMPARE_AND_DELETE_LUA || numKeys !== 1) {
      return Promise.reject(new Error('redis-mock: unsupported EVAL script'));
    }
    if (store.get(key) !== String(rest[1])) return Promise.resolve(0);
    store.delete(key);
    expiries.delete(key);
    return Promise.resolve(1);
  };
}

/**
 * Redis mock pipeline (ROK-2252): queues SETs and runs them on `exec`,
 * resolving ioredis's `[error, result][]` shape.
 */
function mockRedisPipeline(set: ReturnType<typeof mockRedisSet>) {
  return () => {
    const queued: Array<() => Promise<string | null>> = [];
    const pipeline = {
      set: (key: string, value: string, ...args: (string | number)[]) => {
        queued.push(() => set(key, value, ...args));
        return pipeline;
      },
      exec: async (): Promise<Array<[Error | null, unknown]>> => {
        // Every queued op mutates the store synchronously when called, so
        // starting them all in one tick (no await between) keeps two
        // concurrent execs from interleaving — atomic, like real MULTI.
        const pending = queued.map((run) => run());
        const values = await Promise.all(pending);
        return values.map((v): [Error | null, unknown] => [null, v]);
      },
    };
    return pipeline;
  };
}

/**
 * Redis mock MULTI (ROK-2371): queues GET / DEL / SET and runs them in order
 * on `exec` without yielding between them — an atomic read-and-spend
 * (`multi().get(k).del(k)`). Resolves ioredis's `[[err, result], …]` shape.
 */
function mockRedisMulti(
  store: Map<string, string>,
  set: ReturnType<typeof mockRedisSet>,
  del: ReturnType<typeof mockRedisDel>,
) {
  return () => {
    const queued: Array<() => Promise<unknown>> = [];
    const multi = {
      get: (key: string) => {
        queued.push(() => Promise.resolve(store.get(key) ?? null));
        return multi;
      },
      del: (...keys: string[]) => {
        queued.push(() => del(...keys));
        return multi;
      },
      set: (key: string, value: string, ...args: (string | number)[]) => {
        queued.push(() => set(key, value, ...args));
        return multi;
      },
      exec: async (): Promise<Array<[Error | null, unknown]>> => {
        // Every queued op mutates the store synchronously when called, so
        // starting them all in one tick (no await between) keeps two
        // concurrent execs from interleaving — atomic, like real MULTI.
        const pending = queued.map((run) => run());
        const values = await Promise.all(pending);
        return values.map((v): [Error | null, unknown] => [null, v]);
      },
    };
    return multi;
  };
}

export interface RedisMockHandle {
  client: ReturnType<typeof buildRedisMockClient>;
  store: Map<string, string>;
}

/** JSON-array-in-the-store list helpers (ROK-1397: cooptimus review queue). */
function readList(store: Map<string, string>, key: string): string[] {
  const raw = store.get(key);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

function buildRedisMockClient(
  store: Map<string, string>,
  expiries: Map<string, number>,
) {
  return {
    get: (key: string) => Promise.resolve(store.get(key) ?? null),
    mget: (...keys: string[]) =>
      Promise.resolve(keys.map((k) => store.get(k) ?? null)),
    pipeline: mockRedisPipeline(mockRedisSet(store, expiries)),
    multi: mockRedisMulti(
      store,
      mockRedisSet(store, expiries),
      mockRedisDel(store, expiries),
    ),
    getdel: mockRedisGetdel(store, expiries),
    lpush: (key: string, ...values: string[]) => {
      const list = readList(store, key);
      list.unshift(...values.reverse());
      store.set(key, JSON.stringify(list));
      return Promise.resolve(list.length);
    },
    ltrim: (key: string, start: number, stop: number) => {
      const list = readList(store, key);
      const end = stop < 0 ? list.length + stop + 1 : stop + 1;
      store.set(key, JSON.stringify(list.slice(start, end)));
      return Promise.resolve('OK');
    },
    lrange: (key: string, start: number, stop: number) => {
      const list = readList(store, key);
      const end = stop < 0 ? list.length + stop + 1 : stop + 1;
      return Promise.resolve(list.slice(start, end));
    },
    set: mockRedisSet(store, expiries),
    ...mockRedisSets(store, expiries),
    ...mockRedisHashes(store, expiries),
    eval: mockRedisEval(store, expiries),
    setex: (key: string, seconds: number, value: string) => {
      store.set(key, value);
      expiries.set(key, Date.now() + seconds * 1000);
      return Promise.resolve('OK');
    },
    del: mockRedisDel(store, expiries),
    incr: mockRedisIncr(store),
    expire: (key: string, seconds: number) => {
      if (!store.has(key)) return Promise.resolve(0);
      expiries.set(key, Date.now() + seconds * 1000);
      return Promise.resolve(1);
    },
    ttl: mockRedisTtl(store, expiries),
    pttl: mockRedisTtl(store, expiries, 1),
    exists: (...keys: string[]) =>
      Promise.resolve(keys.filter((k) => store.has(k)).length),
    keys: mockRedisKeys(store),
    ping: () => Promise.resolve('PONG'),
    quit: () => Promise.resolve('OK'),
    disconnect: () => undefined,
    status: 'ready',
    duplicate: () => buildRedisMockClient(store, expiries),
  };
}

/** In-memory Redis mock whose backing store is exposed for cross-suite reset. */
export function createRedisMock(): RedisMockHandle {
  const store = new Map<string, string>();
  const expiries = new Map<string, number>();
  return { client: buildRedisMockClient(store, expiries), store };
}
