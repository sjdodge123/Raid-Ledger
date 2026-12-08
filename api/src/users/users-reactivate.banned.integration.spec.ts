/**
 * ROK-2433 (TECH-DEBT L4949) — admin reactivation must NOT reactivate a
 * BANNED user.
 *
 * `reactivateUserById` used to lock and update `where id = ?` only, so a ban
 * landing between the admin's pre-check and the UPDATE was reactivated anyway.
 * It now carries `banned_at IS NULL` like the guild-rejoin path. This runs the
 * REAL UPDATE against Postgres, with a non-banned control proving the guard is
 * specific to the ban.
 */
import { ConflictException, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';
import { reactivateUserById } from './users-reactivate.helpers';

let testApp: TestApp;
const logger = new Logger('users-reactivate.banned.integration');

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function insertDeactivated(
  username: string,
  banned: boolean,
): Promise<number> {
  const [row] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({
        discordId: `discord-${username}`,
        username,
        deactivatedAt: new Date(),
        ...(banned ? { bannedAt: new Date(), banReason: 'abuse' } : {}),
      })
      .returning(),
    username,
  );
  return row.id;
}

async function deactivatedAtOf(userId: number): Promise<Date | null> {
  const row = await testApp.db.query.users.findFirst({
    where: eq(schema.users.id, userId),
  });
  return row?.deactivatedAt ?? null;
}

it('refuses a banned user with a 409 and leaves deactivated_at set', async () => {
  const bannedId = await insertDeactivated('bannedadmin', true);

  await expect(
    reactivateUserById(testApp.db, bannedId, logger),
  ).rejects.toBeInstanceOf(ConflictException);

  expect(await deactivatedAtOf(bannedId)).not.toBeNull();
});

it('still reactivates a non-banned user', async () => {
  const controlId = await insertDeactivated('cleanadmin', false);

  const updated = await reactivateUserById(testApp.db, controlId, logger);

  expect(updated.deactivatedAt).toBeNull();
  expect(await deactivatedAtOf(controlId)).toBeNull();
});

it('keeps the not-found error for a missing user', async () => {
  await expect(
    reactivateUserById(testApp.db, 999_999, logger),
  ).rejects.toThrow('reactivateUserById: user 999999 not found');
});
