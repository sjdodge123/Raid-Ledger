/**
 * ROK-2411 review m4 — the race backstop of `verifyTwitchLink`: the
 * pre-check sees no other holder, the upsert then hits the partial unique
 * index (23505, wrapped like drizzle's `DrizzleQueryError`) → 'taken'.
 * Deterministic, unlike I11's two racing HTTP flows. Plus the M1 detector.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { createDrizzleMock } from '../../../common/testing/drizzle-mock';
import type * as schema from '../../../drizzle/schema';
import {
  isForeignKeyViolation,
  verifyTwitchLink,
} from './twitch-link-write.helpers';

const IDENTITY = { twitchUserId: '1234', login: 'racer' };

function wrapped(code: string): Error {
  return Object.assign(new Error('Failed query: insert …'), {
    cause: { code },
  });
}

function dbWhoseUpsertFails(err: Error) {
  const db = createDrizzleMock();
  db.limit.mockResolvedValue([]);
  db.onConflictDoUpdate.mockRejectedValue(err);
  return db;
}

describe('verifyTwitchLink — race backstop (m4)', () => {
  it("maps a unique violation from the upsert to 'taken'", async () => {
    const db = dbWhoseUpsertFails(wrapped('23505'));
    await expect(
      verifyTwitchLink(
        db as unknown as PostgresJsDatabase<typeof schema>,
        7,
        IDENTITY,
      ),
    ).resolves.toBe('taken');
    expect(db.limit).toHaveBeenCalledTimes(1);
    expect(db.onConflictDoUpdate).toHaveBeenCalledTimes(1);
  });

  it('rethrows any other error for the caller to map', async () => {
    const err = wrapped('23503');
    const db = dbWhoseUpsertFails(err);
    await expect(
      verifyTwitchLink(
        db as unknown as PostgresJsDatabase<typeof schema>,
        7,
        IDENTITY,
      ),
    ).rejects.toBe(err);
  });
});

describe('isForeignKeyViolation (M1)', () => {
  it.each([
    [{ code: '23503' }, true],
    [wrapped('23503'), true],
    [wrapped('23505'), false],
    [new Error('boom'), false],
    [null, false],
  ])('%p → %p', (err, expected) => {
    expect(isForeignKeyViolation(err)).toBe(expected);
  });
});
