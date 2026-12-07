/**
 * ROK-2422 (backlog L4700) — callers that joined one pending `createWebhook`
 * and each timed out log the late arrival ONCE, not once per caller.
 */
import type { Logger } from '@nestjs/common';
import {
  createWebhookBounded,
  FORUM_WEBHOOK_CREATE_TIMEOUT_MS,
  WebhookCreateTimeoutError,
  type PendingWebhookCreates,
} from './hub-forum-discord-webhook.create';

function fakeLogger() {
  const warn = jest.fn<void, [string]>();
  return { warn, logger: { warn } as unknown as Logger };
}

function deferredCreate() {
  let settle: (h: { id: string }) => void = () => undefined;
  let fail: (e: Error) => void = () => undefined;
  const create = jest.fn(
    () =>
      new Promise<{ id: string }>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      }),
  );
  return {
    create,
    land: (id: string) => settle({ id }),
    fail: (e: Error) => fail(e),
  };
}

const lateLines = (warn: jest.Mock<void, [string]>): string[] =>
  warn.mock.calls.map(([m]) => m).filter((m) => m.startsWith('Late '));

async function joinersTimeOut(n: number) {
  const inflight: PendingWebhookCreates = new Map();
  const { warn, logger } = fakeLogger();
  const d = deferredCreate();
  const calls = Array.from({ length: n }, () =>
    createWebhookBounded(inflight, 'c1', d.create, null, logger).catch(
      (e: unknown) => e,
    ),
  );
  await jest.advanceTimersByTimeAsync(FORUM_WEBHOOK_CREATE_TIMEOUT_MS + 1);
  const outcomes = await Promise.all(calls);
  return { warn, d, outcomes };
}

describe('ROK-2422 createWebhookBounded — one late-arrival line per shared create', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('three joiners time out, the create lands late: exactly one "Late webhook" warning', async () => {
    const { warn, d, outcomes } = await joinersTimeOut(3);
    expect(d.create).toHaveBeenCalledTimes(1);
    for (const o of outcomes)
      expect(o).toBeInstanceOf(WebhookCreateTimeoutError);
    d.land('wh-late');
    await jest.advanceTimersByTimeAsync(0);
    expect(lateLines(warn)).toEqual([
      'Late webhook wh-late on c1 landed after the bind gave up; left for reuse',
    ]);
  });

  it('a late failure is also logged once', async () => {
    const { warn, d } = await joinersTimeOut(2);
    d.fail(new Error('boom'));
    await jest.advanceTimersByTimeAsync(0);
    expect(lateLines(warn)).toEqual(['Late createWebhook on c1 failed: boom']);
  });
});
