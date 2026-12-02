/**
 * ROK-2331 — unit coverage for who may convert an LFG group.
 *
 * The query order is the contract: live hand → 'member'; a row already
 * converted into this target → 'retry'; else a CLEARED hand whose holder is
 * a member of the target event → 'member'. The rendered SQL of that last
 * query is asserted so the status / membership rules cannot silently drift.
 * The end-to-end proof is `lfg-creator-convert.integration.spec.ts`.
 */
import { ForbiddenException } from '@nestjs/common';
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import type { LfgDb } from './lfg-query.helpers';
import { at } from '../common/testing/narrow';
import {
  EVENT_MEMBER_SIGNUP_STATUSES,
  authorizeConvert,
  claimClearedHand,
  resolveConvertRole,
} from './lfg-convert-role.helpers';

const USER = 7;
const GAME = 3;
const EVENT = 42;
const dialect = new PgDialect();

let mockDb: MockDb;

beforeEach(() => {
  mockDb = createDrizzleMock();
});

function asDb(m: MockDb): LfgDb {
  return m as unknown as LfgDb;
}

/** Queue one result per `limit()` call, in query order. */
function arrange(...rows: { id: number }[][]): void {
  for (const r of rows) mockDb.limit.mockResolvedValueOnce(r);
}

/** The SQL passed as argument `arg` of a chain method's Nth call. */
function sqlAt(method: jest.Mock, call: number, arg: number): SQL {
  const calls: unknown[][] = method.mock.calls;
  const value: unknown = at(at(calls, call), arg);
  if (!(value instanceof SQL))
    throw new Error(`call ${call} arg ${arg} is not SQL`);
  return value;
}

/** Rendered SQL text of argument `arg` of a chain method's Nth call. */
function sqlOf(method: jest.Mock, call: number, arg: number): string {
  return dialect.sqlToQuery(sqlAt(method, call, arg)).sql;
}

/** Params of the SQL passed as argument `arg` of a chain method's Nth call. */
function paramsOf(method: jest.Mock, call: number, arg: number): unknown[] {
  return dialect.sqlToQuery(sqlAt(method, call, arg)).params;
}

describe('resolveConvertRole (ROK-2331)', () => {
  it('a live hand is a member without reading anything else', async () => {
    arrange([{ id: 1 }]);
    const role = await resolveConvertRole(asDb(mockDb), USER, GAME, {
      eventId: EVENT,
    });
    expect(role).toBe('member');
    expect(mockDb.limit).toHaveBeenCalledTimes(1);
  });

  it('a row converted into this target is a retry', async () => {
    arrange([], [{ id: 2 }]);
    const role = await resolveConvertRole(asDb(mockDb), USER, GAME, {
      eventId: EVENT,
    });
    expect(role).toBe('retry');
  });

  it('a cleared hand of a member of the target event is an event-member', async () => {
    arrange([], [], [{ id: 3 }]);
    const role = await resolveConvertRole(asDb(mockDb), USER, GAME, {
      eventId: EVENT,
    });
    expect(role).toBe('event-member');
    expect(mockDb.innerJoin).toHaveBeenCalledTimes(1);
  });

  it('a cleared hand with no membership of the event is a bystander', async () => {
    arrange([], [], []);
    const role = await resolveConvertRole(asDb(mockDb), USER, GAME, {
      eventId: EVENT,
    });
    expect(role).toBeNull();
  });
});

describe('resolveConvertRole cleared-hand query (ROK-2331)', () => {
  it('joins only signed_up / tentative signups on the target event', async () => {
    arrange([], [], [{ id: 3 }]);
    await resolveConvertRole(asDb(mockDb), USER, GAME, { eventId: EVENT });
    expect(EVENT_MEMBER_SIGNUP_STATUSES).toEqual(['signed_up', 'tentative']);
    expect(paramsOf(mockDb.innerJoin, 0, 1)).toEqual([
      EVENT,
      'signed_up',
      'tentative',
    ]);
  });

  it('the fallback reads only an unexpired CLEARED hand in the group', async () => {
    arrange([], [], [{ id: 3 }]);
    await resolveConvertRole(
      asDb(mockDb),
      USER,
      GAME,
      { eventId: EVENT },
      'd:1',
    );
    const params = paramsOf(mockDb.where, 2, 0);
    expect(params.slice(0, 3)).toEqual([USER, GAME, 'cleared']);
    expect(params.at(-1)).toBe('d:1');
    // f2331 MINOR-1: a `sibling_locked_in` clear never qualifies.
    expect(sqlOf(mockDb.where, 2, 0)).toContain('"cleared_reason" is null');
  });

  it('a poll target never takes the cleared-hand path', async () => {
    arrange([], []);
    const role = await resolveConvertRole(asDb(mockDb), USER, GAME, {
      pollId: 9,
    });
    expect(role).toBeNull();
    expect(mockDb.limit).toHaveBeenCalledTimes(2);
    expect(mockDb.innerJoin).not.toHaveBeenCalled();
  });
});

describe('claimClearedHand (ROK-2331 f2331 MAJOR-1)', () => {
  it('a poll target claims nothing and writes nothing', async () => {
    const n = await claimClearedHand(
      asDb(mockDb),
      USER,
      GAME,
      { pollId: 9 },
      null,
    );
    expect(n).toBe(0);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("flips the member's qualifying cleared hand to converted into the event", async () => {
    mockDb.returning.mockResolvedValueOnce([{ id: 5 }]);
    const n = await claimClearedHand(
      asDb(mockDb),
      USER,
      GAME,
      { eventId: EVENT },
      'd:1',
    );
    expect(n).toBe(1);
    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'converted',
        convertedToPollId: null,
        convertedToEventId: EVENT,
      }),
    );
    // where #0 is the membership subquery (constants only, uncorrelated);
    // where #1 the caller's already-converted-into-this-event row;
    // where #2 the one claimable row; where #3 the UPDATE's id filter.
    expect(paramsOf(mockDb.where, 0, 0)).toEqual([
      USER,
      EVENT,
      'signed_up',
      'tentative',
    ]);
    const pick = sqlOf(mockDb.where, 2, 0);
    expect(pick).toContain('"cleared_reason" is null');
    expect(pick).toContain('exists');
    expect(paramsOf(mockDb.where, 2, 0).slice(0, 3)).toEqual([
      USER,
      GAME,
      'cleared',
    ]);
  });

  // f2331b P2-2: a withdraw-then-re-raise leaves TWO unexpired cleared rows;
  // claiming both listed the creator twice on the converted roster.
  it('claims exactly ONE row: the newest qualifying cleared hand', async () => {
    mockDb.returning.mockResolvedValueOnce([{ id: 5 }]);
    await claimClearedHand(asDb(mockDb), USER, GAME, { eventId: EVENT }, null);
    expect(mockDb.limit).toHaveBeenCalledWith(1);
    const call: unknown[] = mockDb.orderBy.mock.calls[0] ?? [];
    const order = call.map((a) => dialect.sqlToQuery(a as SQL).sql);
    expect(order).toEqual([
      '"lfg_intents"."created_at" desc',
      '"lfg_intents"."id" desc',
    ]);
    expect(sqlOf(mockDb.where, 3, 0)).toContain('"lfg_intents"."id" in');
  });

  // f2331b P2-1/P2-2: once the caller has a row converted into this event
  // (their live hand, or an earlier claim), nothing more is claimed.
  it('claims nothing while the caller already has a row converted into the event', async () => {
    mockDb.returning.mockResolvedValueOnce([]);
    await claimClearedHand(asDb(mockDb), USER, GAME, { eventId: EVENT }, 'd:1');
    expect(sqlOf(mockDb.where, 1, 0)).toContain('"converted_to_event_id" =');
    expect(paramsOf(mockDb.where, 1, 0)).toEqual([
      USER,
      GAME,
      'converted',
      EVENT,
      'd:1',
    ]);
    expect(sqlOf(mockDb.where, 2, 0)).toContain('not exists');
  });
});

describe('authorizeConvert (ROK-2331)', () => {
  it('403s a bystander', async () => {
    arrange([], [], []);
    await expect(
      authorizeConvert(asDb(mockDb), USER, GAME, { eventId: EVENT }, null),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ROK-2326 Lead decision: a retry-only caller (their row already converted
  // into this target, no live hand) stays idempotent — the role passes
  // through so the service answers `{ converted: 0 }`, not a 403.
  it('passes a retry-only caller through as a retry', async () => {
    arrange([], [{ id: 9 }], []);
    await expect(
      authorizeConvert(asDb(mockDb), USER, GAME, { eventId: EVENT }, null),
    ).resolves.toBe('retry');
  });

  it('passes the resolved role through', async () => {
    arrange([], [], [{ id: 3 }]);
    await expect(
      authorizeConvert(asDb(mockDb), USER, GAME, { eventId: EVENT }, null),
    ).resolves.toBe('event-member');
  });
});
