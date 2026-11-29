/**
 * ROK-2380 (#9): the list's signup preview leaves out signups that no longer
 * hold a place, and loads characters only for the users it keeps.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { SQL } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import { getSignupsPreviewForEvents } from './event-response-signups.helpers';

const dialect = new PgDialect();

function signupRow(eventId: number, userId: number) {
  return {
    eventId,
    userId,
    discordId: `d${userId}`,
    username: `user${userId}`,
    avatar: null,
    customAvatarUrl: null,
    signedUpAt: new Date(userId * 1000),
  };
}

/** Rendered SQL + params of the n-th `where(...)` call. */
function renderedWhere(mockDb: MockDb, call: number) {
  const arg: unknown = mockDb.where.mock.calls[call]?.[0];
  if (!(arg instanceof SQL))
    throw new Error(`where() call #${call} is not SQL`);
  return dialect.sqlToQuery(arg);
}

async function runPreview(
  mockDb: MockDb,
  signups: ReturnType<typeof signupRow>[],
  characters: { userId: number; gameId: number; avatarUrl: string | null }[],
  limit: number,
) {
  mockDb.orderBy.mockResolvedValueOnce(signups);
  mockDb.where.mockReturnValueOnce(mockDb).mockResolvedValueOnce(characters);
  const db = mockDb as unknown as PostgresJsDatabase<typeof schema>;
  return getSignupsPreviewForEvents(db, [1, 2], limit);
}

describe('getSignupsPreviewForEvents (ROK-2380 #9)', () => {
  it('filters the signup query to statuses that hold a place', async () => {
    const mockDb = createDrizzleMock();
    await runPreview(mockDb, [signupRow(1, 10)], [], 5);
    const { sql, params } = renderedWhere(mockDb, 0);
    expect(sql).toContain('"event_signups"."status" not in');
    expect(params).toEqual(
      expect.arrayContaining(['roached_out', 'departed', 'declined']),
    );
  });

  it('loads characters only for the users kept per event', async () => {
    const mockDb = createDrizzleMock();
    const signups = [
      ...[10, 11, 12].map((u) => signupRow(1, u)),
      ...[20, 21, 22].map((u) => signupRow(2, u)),
    ];
    await runPreview(mockDb, signups, [], 2);
    expect(renderedWhere(mockDb, 1).params).toEqual([10, 11, 20, 21]);
  });

  it('keeps fetch order, the limit and character attachment unchanged', async () => {
    const mockDb = createDrizzleMock();
    const signups = [signupRow(1, 10), signupRow(1, 11), signupRow(1, 12)];
    const chars = [{ userId: 11, gameId: 7, avatarUrl: 'a.png' }];
    const preview = await runPreview(mockDb, signups, chars, 2);
    expect(preview.get(1)).toEqual([
      {
        id: 10,
        discordId: 'd10',
        username: 'user10',
        avatar: null,
        customAvatarUrl: null,
      },
      {
        id: 11,
        discordId: 'd11',
        username: 'user11',
        avatar: null,
        customAvatarUrl: null,
        characters: [{ gameId: 7, avatarUrl: 'a.png' }],
      },
    ]);
    expect(preview.has(2)).toBe(false);
  });
});
