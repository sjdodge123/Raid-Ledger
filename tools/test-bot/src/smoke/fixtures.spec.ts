#!/usr/bin/env npx tsx
/**
 * TDD failing tests for ROK-952: channelForTest() helper.
 *
 * Tests the NEW `channelForTest` function that will be exported from fixtures.ts.
 * This function distributes embed tests across a pool of channels to avoid
 * message collisions in the default notification channel.
 *
 * Also covers enableScheduledEvents surfacing a failed POST (TDB:2001).
 *
 * Run: TEST_BOT_TOKEN=unit-spec-placeholder TEST_GUILD_ID=0 \
 *   npx tsx src/smoke/fixtures.spec.ts
 */
import assert from 'node:assert/strict';

import type { ApiClient } from './api.js';
import {
  channelForTest,
  channelForGame,
  enableScheduledEvents,
  linkDiscord,
} from './fixtures.js';
import type { ChannelSlot } from './types.js';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`  FAIL  ${name}`);
    console.log(`        ${msg}`);
  }
}

async function testAsync(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`  FAIL  ${name}`);
    console.log(`        ${msg}`);
  }
}

console.log('fixtures.spec.ts — channelForTest\n');

// --- channelForTest tests ---

test('returns defaultChannelId when channelPool is undefined', () => {
  const ctx = {
    defaultChannelId: 'ch-default-123',
  } as { defaultChannelId: string; channelPool?: ChannelSlot[] };

  const result = channelForTest(ctx, 0);
  assert.deepEqual(result, { channelId: 'ch-default-123' });
});

test('returns defaultChannelId when channelPool is empty', () => {
  const ctx = {
    defaultChannelId: 'ch-default-456',
    channelPool: [] as ChannelSlot[],
  };

  const result = channelForTest(ctx, 0);
  assert.deepEqual(result, { channelId: 'ch-default-456' });
});

test('returns pool entry at given index', () => {
  const ctx = {
    defaultChannelId: 'ch-default-789',
    channelPool: [
      { channelId: 'ch-pool-0', gameId: 1, bindingId: 'b0' },
      { channelId: 'ch-pool-1', gameId: 2, bindingId: 'b1' },
      { channelId: 'ch-pool-2', gameId: 3, bindingId: 'b2' },
    ],
  };

  const result = channelForTest(ctx, 1);
  assert.deepEqual(result, { channelId: 'ch-pool-1', gameId: 2 });
});

test('wraps around when index exceeds pool length', () => {
  const ctx = {
    defaultChannelId: 'ch-default-abc',
    channelPool: [
      { channelId: 'ch-pool-a', gameId: 1, bindingId: 'ba' },
      { channelId: 'ch-pool-b', gameId: 2, bindingId: 'bb' },
      { channelId: 'ch-pool-c', gameId: 3, bindingId: 'bc' },
    ],
  };

  // index 5 % 3 = 2, so should return pool[2]
  const result = channelForTest(ctx, 5);
  assert.deepEqual(result, { channelId: 'ch-pool-c', gameId: 3 });
});

test('returns first pool entry for index 0', () => {
  const ctx = {
    defaultChannelId: 'ch-default-xyz',
    channelPool: [
      { channelId: 'ch-pool-first', gameId: 1, bindingId: 'bf' },
      { channelId: 'ch-pool-second', gameId: 2, bindingId: 'bs' },
    ],
  };

  const result = channelForTest(ctx, 0);
  assert.deepEqual(result, { channelId: 'ch-pool-first', gameId: 1 });
});

test('wraps correctly for large index values', () => {
  const ctx = {
    defaultChannelId: 'ch-default-lg',
    channelPool: [
      { channelId: 'ch-a', gameId: 1, bindingId: 'b1' },
      { channelId: 'ch-b', gameId: 2, bindingId: 'b2' },
    ],
  };

  // index 100 % 2 = 0
  const result = channelForTest(ctx, 100);
  assert.deepEqual(result, { channelId: 'ch-a', gameId: 1 });

  // index 101 % 2 = 1
  const result2 = channelForTest(ctx, 101);
  assert.deepEqual(result2, { channelId: 'ch-b', gameId: 2 });
});

// --- channelForGame tests ---

console.log('\nfixtures.spec.ts — channelForGame\n');

test('returns defaultChannelId when gameId is undefined', () => {
  const ctx = { defaultChannelId: 'ch-def', channelPool: [{ gameId: 1, channelId: 'ch-1', bindingId: 'b1' }] };
  assert.equal(channelForGame(ctx, undefined), 'ch-def');
});

test('returns defaultChannelId when pool is empty', () => {
  const ctx = { defaultChannelId: 'ch-def', channelPool: [] };
  assert.equal(channelForGame(ctx, 5), 'ch-def');
});

test('returns bound channel when game is in pool', () => {
  const ctx = {
    defaultChannelId: 'ch-def',
    channelPool: [
      { gameId: 10, channelId: 'ch-10', bindingId: 'b10' },
      { gameId: 20, channelId: 'ch-20', bindingId: 'b20' },
    ],
  };
  assert.equal(channelForGame(ctx, 20), 'ch-20');
});

test('returns defaultChannelId when game is not in pool', () => {
  const ctx = {
    defaultChannelId: 'ch-def',
    channelPool: [{ gameId: 10, channelId: 'ch-10', bindingId: 'b10' }],
  };
  assert.equal(channelForGame(ctx, 99), 'ch-def');
});

// --- enableScheduledEvents tests (TDB:2001) ---

console.log('\nfixtures.spec.ts — enableScheduledEvents\n');

await testAsync('rejects when the enable POST fails', async () => {
  const api = {
    post: async () => {
      throw new Error('boom');
    },
  } as unknown as ApiClient;
  // A swallowed failure would leave scheduled events OFF while the toggle
  // refcount counts a hold, so every SE test that follows would time out.
  await assert.rejects(
    enableScheduledEvents(api),
    /boom/,
    'enableScheduledEvents must surface a failed POST, not swallow it',
  );
});

// --- linkDiscord body (ROK-2421) ---

console.log('\nfixtures.spec.ts — linkDiscord quietDms\n');

/** ApiClient stub that records every POST body. */
function recordingApi(bodies: unknown[]): ApiClient {
  return {
    post: async (_path: string, body: unknown) => {
      bodies.push(body);
      return {};
    },
  } as unknown as ApiClient;
}

await testAsync('sends quietDms: true for a synthetic snowflake', async () => {
  const bodies: unknown[] = [];
  await linkDiscord(recordingApi(bodies), 7, '100000000000001628', 'SmokeOperator', { quietDms: true });
  assert.deepEqual(bodies, [
    { userId: 7, discordId: '100000000000001628', username: 'SmokeOperator', quietDms: true },
  ]);
});

await testAsync('omits quietDms when not asked (the real companion bot keeps DMs)', async () => {
  const bodies: unknown[] = [];
  await linkDiscord(recordingApi(bodies), 7, '123456789012345678', 'SmokeTestBot');
  assert.deepEqual(bodies, [
    { userId: 7, discordId: '123456789012345678', username: 'SmokeTestBot' },
  ]);
});

// --- Summary ---

console.log(`\n${passed} passed, ${failed} failed, ${passed + failed} total`);
if (failed > 0) process.exit(1);
