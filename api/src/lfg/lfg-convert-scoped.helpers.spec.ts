/**
 * ROK-2352 P2-8 — a convert takes the per-game group lock BEFORE it flips any
 * hand, inside one transaction.
 */
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import { convertGroupLocked } from './lfg-convert-scoped.helpers';

describe('convertGroupLocked (ROK-2352 P2-8)', () => {
  let db: MockDb;
  const order: string[] = [];

  beforeEach(() => {
    order.length = 0;
    db = createDrizzleMock();
    db.transaction.mockImplementation((cb: (tx: MockDb) => unknown) =>
      Promise.resolve(cb(db)),
    );
    db.execute.mockImplementation(() => {
      order.push('lock');
      return Promise.resolve([]);
    });
    db.update.mockImplementation(() => {
      order.push('update');
      return db;
    });
    db.returning.mockResolvedValue([{ userId: 1 }, { userId: 2 }]);
  });

  it('locks the game group, then converts only the scoped group', async () => {
    const converted = await convertGroupLocked(
      db as never,
      42,
      { pollId: 7 },
      'raid:409',
    );

    expect(converted).toEqual({ converted: 2, claimed: false });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['lock', 'update']);
    const lock = JSON.stringify(db.execute.mock.calls[0]?.[0]);
    expect(lock).toContain('pg_advisory_xact_lock');
    expect(lock).toContain('lfg:42');
  });

  // ROK-2331 f2331 MAJOR-1: an event member converting through their cleared
  // hand claims it under the lock first, so a repeat call becomes a retry.
  it('claims the event member hand under the lock, then converts', async () => {
    db.limit.mockResolvedValueOnce([]); // no live hand under the lock
    db.returning.mockResolvedValueOnce([{ id: 9 }]);
    const result = await convertGroupLocked(
      db as never,
      42,
      { eventId: 7 },
      'raid:409',
      { userId: 5, role: 'event-member' },
    );
    expect(result).toEqual({ converted: 2, claimed: true });
    expect(order).toEqual(['lock', 'update', 'update']);
  });

  it('converts nobody when the hand was already claimed', async () => {
    db.limit.mockResolvedValueOnce([]); // no live hand under the lock
    db.returning.mockResolvedValueOnce([]);
    const result = await convertGroupLocked(
      db as never,
      42,
      { eventId: 7 },
      'raid:409',
      { userId: 5, role: 'event-member' },
    );
    expect(result).toEqual({ converted: 0, claimed: false });
    expect(order).toEqual(['lock', 'update']);
  });

  // f2331b P2-1: the pre-check said 'member' (live hand), but the signup
  // listener cleared that hand before the lock. The caller's cleared hand is
  // still claimed, AFTER the group flip and under the same lock.
  it("a 'member' caller's hand cleared by a race is claimed under the lock", async () => {
    db.returning
      .mockResolvedValueOnce([{ userId: 1 }, { userId: 2 }]) // convertGroup
      .mockResolvedValueOnce([{ id: 9 }]); // claimClearedHand
    const result = await convertGroupLocked(
      db as never,
      42,
      { eventId: 7 },
      'raid:409',
      { userId: 5, role: 'member' },
    );
    expect(result).toEqual({ converted: 2, claimed: true });
    expect(order).toEqual(['lock', 'update', 'update']);
  });

  // f2331b P2-3: only the claim changed a row — still a change to announce.
  it('reports a claim-only conversion as claimed', async () => {
    db.limit.mockResolvedValueOnce([]); // no live hand under the lock
    db.returning
      .mockResolvedValueOnce([{ id: 9 }]) // claimClearedHand
      .mockResolvedValueOnce([]); // convertGroup: no live hands left
    const result = await convertGroupLocked(
      db as never,
      42,
      { eventId: 7 },
      null,
      { userId: 5, role: 'event-member' },
    );
    expect(result).toEqual({ converted: 0, claimed: true });
  });

  // f2331c P2: the caller re-raised their hand after authorizeConvert said
  // 'event-member' but before the lock. Under the lock they hold a LIVE hand,
  // so the convert takes the member path: the flip converts the live hand and
  // the claim (after it) finds a row already converted into the event — the
  // old cleared row is never claimed, so the roster lists them once.
  it('a live hand that appears before the lock takes the member path, no claim', async () => {
    db.limit.mockResolvedValueOnce([{ id: 11 }]); // live hand under the lock
    db.returning
      .mockResolvedValueOnce([{ userId: 1 }, { userId: 11 }]) // convertGroup
      .mockResolvedValueOnce([]); // claimClearedHand: blocked
    const result = await convertGroupLocked(
      db as never,
      42,
      { eventId: 7 },
      'raid:409',
      { userId: 5, role: 'event-member' },
    );
    expect(result).toEqual({ converted: 2, claimed: false });
    expect(order).toEqual(['lock', 'update', 'update']);
  });
});
