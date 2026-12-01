/**
 * ROK-2331 — unit coverage for who may convert an LFG group.
 *
 * The query order is the contract: live hand → 'member'; a row already
 * converted into this target → 'retry'; else a CLEARED hand whose holder is
 * a member of the target event → 'member'. The rendered SQL of that last
 * query is asserted so the status / membership rules cannot silently drift.
 * The end-to-end proof is `lfg-creator-convert.integration.spec.ts`.
 */
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import type { LfgDb } from './lfg-query.helpers';
import { at } from '../common/testing/narrow';
import {
  EVENT_MEMBER_SIGNUP_STATUSES,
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

/** Params of the SQL passed as argument `arg` of a chain method's Nth call. */
function paramsOf(method: jest.Mock, call: number, arg: number): unknown[] {
  const calls: unknown[][] = method.mock.calls;
  const value: unknown = at(at(calls, call), arg);
  if (!(value instanceof SQL))
    throw new Error(`call ${call} arg ${arg} is not SQL`);
  return dialect.sqlToQuery(value).params;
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

  it('a cleared hand of a member of the target event is a member', async () => {
    arrange([], [], [{ id: 3 }]);
    const role = await resolveConvertRole(asDb(mockDb), USER, GAME, {
      eventId: EVENT,
    });
    expect(role).toBe('member');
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
