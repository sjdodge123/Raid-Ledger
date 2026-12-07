/** ROK-1428 — the in-memory Redis mock's SET NX/XX + PX/EX and its EVAL subset. */
import { COMPARE_AND_DELETE_LUA, SET_IF_LEASE_HELD_LUA } from '../redis-lease';
import { createRedisMock } from './redis-mock';

describe('redis-mock set (NX / XX / PX / EX)', () => {
  it('NX sets only when the key is absent', async () => {
    const { client } = createRedisMock();
    expect(await client.set('k', 'a', 'PX', 1000, 'NX')).toBe('OK');
    expect(await client.set('k', 'b', 'PX', 1000, 'NX')).toBeNull();
    expect(await client.get('k')).toBe('a');
  });

  it('XX sets only when the key already exists', async () => {
    const { client } = createRedisMock();
    expect(await client.set('k', 'a', 'XX')).toBeNull();
    expect(await client.get('k')).toBeNull();
    await client.set('k', 'a');
    expect(await client.set('k', 'b', 'XX')).toBe('OK');
    expect(await client.get('k')).toBe('b');
  });

  it('PX and EX record an expiry that ttl reports', async () => {
    const { client } = createRedisMock();
    await client.set('px', 'v', 'PX', 30_000, 'NX');
    await client.set('ex', 'v', 'EX', 60);
    expect(await client.ttl('px')).toBe(30);
    expect(await client.ttl('ex')).toBe(60);
  });
});

describe('redis-mock eval (compare-and-delete only)', () => {
  it('deletes the key when the token matches and returns 1', async () => {
    const { client } = createRedisMock();
    await client.set('lease', 'tok', 'PX', 1000, 'NX');
    expect(await client.eval(COMPARE_AND_DELETE_LUA, 1, 'lease', 'tok')).toBe(
      1,
    );
    expect(await client.get('lease')).toBeNull();
    expect(await client.ttl('lease')).toBe(-2);
  });

  it('leaves a lease held under another token and returns 0', async () => {
    const { client } = createRedisMock();
    await client.set('lease', 'theirs', 'PX', 1000, 'NX');
    expect(await client.eval(COMPARE_AND_DELETE_LUA, 1, 'lease', 'mine')).toBe(
      0,
    );
    expect(await client.get('lease')).toBe('theirs');
  });

  it('returns 0 for a missing key', async () => {
    const { client } = createRedisMock();
    expect(await client.eval(COMPARE_AND_DELETE_LUA, 1, 'gone', 'tok')).toBe(0);
  });

  it('rejects any other script with a clear error', async () => {
    const { client } = createRedisMock();
    await expect(client.eval('return 1', 0)).rejects.toThrow(
      'redis-mock: unsupported EVAL script',
    );
  });
});

describe('redis-mock eval (set-if-lease-held, ROK-2425)', () => {
  const run = (client: ReturnType<typeof createRedisMock>['client']) =>
    client.eval(SET_IF_LEASE_HELD_LUA, 2, 'lease', 'snap', 'tok', 'new', 300);

  it('lease held → writes with EX and returns [1, previous]', async () => {
    const { client } = createRedisMock();
    await client.set('lease', 'tok', 'EX', 110, 'NX');
    await client.set('snap', 'old');
    expect(await run(client)).toEqual([1, 'old']);
    expect(await client.get('snap')).toBe('new');
    expect(await client.ttl('snap')).toBe(300);
  });

  it('lease held, no previous value → [1, null]', async () => {
    const { client } = createRedisMock();
    await client.set('lease', 'tok', 'EX', 110, 'NX');
    expect(await run(client)).toEqual([1, null]);
  });

  it('lease held by another token → [0], nothing written', async () => {
    const { client } = createRedisMock();
    await client.set('lease', 'theirs', 'EX', 110, 'NX');
    await client.set('snap', 'old');
    expect(await run(client)).toEqual([0]);
    expect(await client.get('snap')).toBe('old');
  });
});

describe('redis-mock multi (ROK-2371 read-and-spend)', () => {
  it('resolves the ioredis [[err, result], …] shape in queue order', async () => {
    const { client } = createRedisMock();
    await client.set('k', 'v');
    const out = await client.multi().get('k').del('k').exec();
    expect(out).toEqual([
      [null, 'v'],
      [null, 1],
    ]);
    expect(await client.get('k')).toBeNull();
  });

  it('two concurrent execs never both read the value (no interleaving)', async () => {
    const { client } = createRedisMock();
    await client.set('k', 'v');
    const [a, b] = await Promise.all([
      client.multi().get('k').del('k').exec(),
      client.multi().get('k').del('k').exec(),
    ]);
    expect([a?.[0]?.[1], b?.[0]?.[1]].filter((r) => r === 'v')).toHaveLength(1);
  });
});
