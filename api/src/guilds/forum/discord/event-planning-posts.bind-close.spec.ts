/**
 * ROK-2434 (unit) — the bind hook never fails a bind: a throwing UPDATE is
 * logged and reported as 0, and a rejecting sweep kick is caught. The
 * UPDATE's row selection is proven against a real DB in the integration
 * specs.
 */
import * as Sentry from '@sentry/nestjs';
import { EventPlanningBindClose } from './event-planning-posts.bind-close';
import type { EventPlanningPostsLockSweep } from './event-planning-posts.lock';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

const settle = () => new Promise((r) => setImmediate(r));

function fakeDb(result: Promise<{ id: number }[]>) {
  const returning = jest.fn(() => result);
  const where = jest.fn(() => ({ returning }));
  const set = jest.fn(() => ({ where }));
  return { db: { update: () => ({ set }) } as unknown as ForumDiscordDb, set };
}

function make(result: Promise<{ id: number }[]>, sweep = jest.fn()) {
  const f = fakeDb(result);
  const hook = new EventPlanningBindClose(f.db, {
    sweep,
  } as unknown as EventPlanningPostsLockSweep);
  return { hook, ...f, sweep };
}

beforeEach(() => jest.mocked(Sentry.captureException).mockClear());

describe('ROK-2434 EventPlanningBindClose', () => {
  it('closeForBoundHub stamps closes_at = now and returns the row count', async () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const { hook, set } = make(Promise.resolve([{ id: 1 }, { id: 2 }]));
    await expect(hook.closeForBoundHub(9, now)).resolves.toBe(2);
    expect(set).toHaveBeenCalledWith({ closesAt: now });
  });

  it('closeAfterBind swallows a DB failure (0, reported)', async () => {
    const { hook } = make(Promise.reject(new Error('db down')));
    await expect(hook.closeAfterBind(9)).resolves.toBe(0);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('kickSweep is fire-and-forget: a rejecting sweep is caught', async () => {
    const sweep = jest.fn().mockRejectedValue(new Error('discord down'));
    const { hook } = make(Promise.resolve([]), sweep);
    expect(() => hook.kickSweep()).not.toThrow();
    await settle();
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});
