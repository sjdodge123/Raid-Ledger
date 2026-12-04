/**
 * Deleting a user while their SPA rotates its refresh token (CI run
 * 47049578255: Postgres `deadlock detected`, once with the delete as victim).
 *
 * Interleaving, deterministic: the rotation transaction takes the family lock
 * and consumes the presented row (row lock), then PAUSES before its child
 * insert. `deleteUserTransaction` starts and runs until it waits on a lock
 * held by the rotation. Only then does the rotation insert its child — the FK
 * check takes FOR KEY SHARE on the users row — and commit.
 *
 * Before the fix the delete held FOR UPDATE on the users row and waited on the
 * consumed refresh row while the child insert waited on the users row, so
 * Postgres aborted one side; the assertion then fails with
 * `deadlock detected` in `rotateError` or `deleteError` (Received side).
 */
import { eq, sql } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { defined, nonEmpty } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import { RefreshTokenService } from '../auth/refresh/refresh-token.service';
import { hashToken } from '../auth/refresh/refresh-token.helpers';
import {
  consumeRow,
  lockFamilyOfToken,
  REFRESH_FAMILY_LOCK_CLASS,
} from '../auth/refresh/refresh-rotation.helpers';
import { deleteUserTransaction } from './users-delete.helpers';

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function seedUser(tag: string): Promise<number> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${tag}`, username: tag })
      .returning({ id: schema.users.id }),
    'user',
  );
  return u.id;
}

function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/** `rotate`'s lock sequence: family lock → consume → (pause) → child insert. */
async function rotationPausedBeforeMint(
  rawToken: string,
  consumed: () => void,
  release: Promise<void>,
): Promise<void> {
  const presented = hashToken(rawToken);
  await testApp.db.transaction(async (tx) => {
    defined(await lockFamilyOfToken(tx, presented), 'family of token');
    const parent = defined(await consumeRow(tx, presented), 'consumed row');
    consumed();
    await release;
    await tx.insert(schema.refreshTokens).values({
      userId: parent.userId,
      tokenHash: hashToken(`${rawToken}-child`),
      familyId: parent.familyId,
      authMethod: parent.authMethod,
      userAgent: parent.userAgent,
      expiresAt: new Date(Date.now() + 60_000),
    });
  });
}

/**
 * A session of THIS database waiting on another transaction (pre-fix: the
 * consumed row's lock) or on a refresh-family advisory lock (the fix).
 */
async function lockWaiterExists(): Promise<boolean> {
  const rows = await testApp.db.execute<{ waiting: number }>(sql`
    SELECT count(*)::int AS waiting
    FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE NOT l.granted AND a.datname = current_database() AND (
      l.locktype = 'transactionid' OR (
        l.locktype = 'advisory' AND l.objsubid = 2
        AND l.classid::text = ${String(REFRESH_FAMILY_LOCK_CLASS)}
      )
    )
  `);
  return defined(rows[0], 'pg_locks count row').waiting > 0;
}

/** Resolve once some session waits on a lock (the delete, behind the rotation). */
async function untilDeleteBlocks(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await lockWaiterExists()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('delete never waited on the paused rotation');
}

function errorText(result: PromiseSettledResult<void>): string | null {
  if (result.status === 'fulfilled') return null;
  const reason: unknown = result.reason;
  return reason instanceof Error ? reason.message : String(reason);
}

async function leftovers(userId: number) {
  const users = await testApp.db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  const tokens = await testApp.db
    .select({ id: schema.refreshTokens.id })
    .from(schema.refreshTokens)
    .where(eq(schema.refreshTokens.userId, userId));
  return { userLeft: users.length > 0, refreshRowsLeft: tokens.length };
}

describe('user delete vs refresh-token rotation (deadlock)', () => {
  it('deletes the user and lets the rotation commit — no deadlock', async () => {
    const userId = await seedUser('delete-racer');
    const reassignTo = testApp.seed.adminUser.id;
    const issued = await testApp.app
      .get(RefreshTokenService)
      .issue(userId, { authMethod: 'local' });
    const consumed = gate();
    const release = gate();
    const rotation = rotationPausedBeforeMint(
      issued.rawToken,
      consumed.open,
      release.wait,
    );
    await Promise.race([consumed.wait, rotation]);
    const deletion = deleteUserTransaction(testApp.db, userId, reassignTo);
    try {
      await untilDeleteBlocks();
    } finally {
      release.open();
    }
    const [rot, del] = await Promise.allSettled([rotation, deletion]);
    expect({
      rotateError: errorText(rot),
      deleteError: errorText(del),
      ...(await leftovers(userId)),
    }).toEqual({
      rotateError: null,
      deleteError: null,
      userLeft: false,
      refreshRowsLeft: 0,
    });
  });
});
