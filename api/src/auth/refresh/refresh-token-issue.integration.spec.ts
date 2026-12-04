/**
 * ROK-2398 — a login racing a user delete must answer 401, not 500.
 *
 * `RefreshTokenService.issue()` used to insert the new family row bare, so a
 * login whose user was deleted in between failed the
 * `refresh_tokens_user_id_fkey` check (Postgres 23503) and surfaced as a 500.
 * It now reads the user row FOR SHARE in the insert's transaction and throws
 * `UnauthorizedException` when the row is gone. Real Postgres, real service.
 */
import { UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import { truncateAllTables } from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import * as schema from '../../drizzle/schema';
import { RefreshTokenService } from './refresh-token.service';

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function makeUser(name: string): Promise<number> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, role: 'member' })
      .returning({ id: schema.users.id }),
    `user ${name}`,
  );
  return u.id;
}

async function refreshRowsFor(userId: number): Promise<number> {
  const rows = await testApp.db
    .select({ id: schema.refreshTokens.id })
    .from(schema.refreshTokens)
    .where(eq(schema.refreshTokens.userId, userId));
  return rows.length;
}

describe('ROK-2398 RefreshTokenService.issue — deleted user', () => {
  it('rejects a deleted user with UnauthorizedException (401), not an FK error', async () => {
    const userId = await makeUser('rok2398-gone');
    await testApp.db.delete(schema.users).where(eq(schema.users.id, userId));
    const service = testApp.app.get(RefreshTokenService);

    const outcome = await service
      .issue(userId, { authMethod: 'local' })
      .then(
        () => 'issued',
        (err: unknown) =>
          err instanceof UnauthorizedException
            ? 'unauthorized'
            : `other error: ${String(err)}`,
      );

    expect(outcome).toBe('unauthorized');
    expect(await refreshRowsFor(userId)).toBe(0);
  });

  it('still issues a family for a live user', async () => {
    const userId = await makeUser('rok2398-live');
    const service = testApp.app.get(RefreshTokenService);

    const issued = await service.issue(userId, { authMethod: 'local' });

    expect(issued.userId).toBe(userId);
    expect(issued.rawToken.length).toBeGreaterThan(0);
    expect(await refreshRowsFor(userId)).toBe(1);
  });
});
