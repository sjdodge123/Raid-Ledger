import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { releaseGraceClaim } from './lineup-grace-claim.helpers';

const dialect = new PgDialect();

/** A db whose row carries `current`; records the UPDATE's WHERE as SQL text. */
function fakeDb(current: Date | null) {
  const updates: string[] = [];
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve([{ pendingAdvanceAt: current }]),
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: (cond: SQL) => {
          updates.push(dialect.sqlToQuery(cond).sql);
          return Promise.resolve();
        },
      }),
    }),
  };
  return { db: db as never, updates };
}

describe('releaseGraceClaim (ROK-2454)', () => {
  const claimA = new Date('2026-12-11T10:00:00.000Z');
  const claimB = new Date('2026-12-11T10:00:00.250Z');

  it('a stale claim A leaves a newer claim B and its job alone', async () => {
    const { db, updates } = fakeDb(claimB);
    const queue = { cancelGraceAdvance: jest.fn() };
    const released = await releaseGraceClaim(db, queue, {
      id: 42,
      pendingAdvanceAt: claimA,
    });
    expect({
      released,
      cancels: queue.cancelGraceAdvance.mock.calls,
      updates,
    }).toEqual({ released: false, cancels: [], updates: [] });
  });

  // Batch P: the running job is the only job for the live claim, and it is
  // ACTIVE — a cancel could only remove the `-r` twin a claim B, made between
  // the compare SELECT and the cancel, had just been given.
  it('the live claim compare-and-clears and cancels no queued job', async () => {
    const { db, updates } = fakeDb(new Date(claimA.getTime()));
    const queue = { cancelGraceAdvance: jest.fn() };
    const released = await releaseGraceClaim(db, queue, {
      id: 42,
      pendingAdvanceAt: claimA,
    });
    expect({
      released,
      cancels: queue.cancelGraceAdvance.mock.calls,
      updates,
    }).toEqual({
      released: true,
      cancels: [],
      updates: [expect.stringMatching(/"pending_advance_at" = \$\d/)],
    });
  });

  it('no captured claim keeps the old clear-by-id', async () => {
    const { db, updates } = fakeDb(null);
    const queue = { cancelGraceAdvance: jest.fn() };
    await releaseGraceClaim(db, queue, { id: 42, pendingAdvanceAt: null });
    expect(queue.cancelGraceAdvance).toHaveBeenCalledWith(42);
    expect(updates).toHaveLength(1);
    expect(updates[0]).not.toMatch(/pending_advance_at/);
  });
});
