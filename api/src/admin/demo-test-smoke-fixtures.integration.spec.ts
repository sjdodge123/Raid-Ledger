/**
 * ROK-2421 — the Discord smoke harness stops poisoning its own fixture users.
 *
 * 1. `POST /admin/test/link-discord` with `quietDms: true` links the synthetic
 *    snowflake AND turns the user's Discord channel off for every type.
 * 2. `repairSmokeFixtureUsers` (run by `reset-to-seed`) reactivates + unlinks
 *    ONLY rows carrying an exact harness (discord_id, username) pair; a real
 *    member that shares half the pair stays deactivated and linked.
 */
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { SettingsService } from '../settings/settings.service';
import * as schema from '../drizzle/schema';
import { NOTIFICATION_TYPES } from '../drizzle/schema/notification-preferences';
import { repairSmokeFixtureUsers } from './demo-test-smoke-fixtures.helpers';
import { muteDiscordDms } from './demo-test-quiet-dms.helpers';
import {
  clearAuthUserCache,
  getCachedAuthUser,
  setCachedAuthUser,
} from '../auth/auth-user-cache';

const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;
const DEACTIVATED = new Date('2026-12-01T00:00:00Z');

interface UserSeed {
  username: string;
  discordId?: string;
  deactivatedAt?: Date;
  bannedAt?: Date;
}

function describeSmokeFixtures() {
  let testApp: TestApp;
  let adminToken: string;

  async function enableDemoMode(): Promise<void> {
    process.env.DEMO_MODE = 'true';
    await testApp.app.get(SettingsService).setDemoMode(true);
  }

  async function insertUser(seed: UserSeed): Promise<number> {
    const [row] = await testApp.db
      .insert(schema.users)
      .values({ role: 'member', ...seed })
      .returning({ id: schema.users.id });
    if (!row) throw new Error(`insert ${seed.username} returned no row`);
    return row.id;
  }

  async function loadUser(id: number) {
    const [row] = await testApp.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id));
    if (!row) throw new Error(`user ${id} missing`);
    return row;
  }

  async function loadPrefs(userId: number) {
    const [row] = await testApp.db
      .select()
      .from(schema.userNotificationPreferences)
      .where(eq(schema.userNotificationPreferences.userId, userId));
    return row;
  }

  function cacheAuthUser(id: number, discordId: string): void {
    setCachedAuthUser(id, {
      role: 'member',
      discordId,
      deactivatedAt: null,
      kickedAt: null,
      bannedAt: null,
      banReason: null,
      tokenVersion: 0,
    });
  }

  beforeAll(async () => {
    testApp = await getTestApp();
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    await enableDemoMode();
  });

  afterAll(() => {
    if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
  });

  afterEach(async () => {
    // Serial ids restart after truncate: a seeded cache entry must not
    // shadow the next test's admin.
    clearAuthUserCache();
    testApp.seed = await truncateAllTables(testApp.db);
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    await enableDemoMode();
  });

  describe('POST /admin/test/link-discord quietDms', () => {
    it('quietDms: true links the snowflake and turns Discord off for every type', async () => {
      const userId = await insertUser({ username: 'demo-a' });
      const res = await testApp.request
        .post('/admin/test/link-discord')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          userId,
          discordId: '100000000000001628',
          username: 'SmokeOperator',
          quietDms: true,
        });
      expect(res.status).toBe(200);
      expect((await loadUser(userId)).discordId).toBe('100000000000001628');
      const prefs = await loadPrefs(userId);
      const stillOn = NOTIFICATION_TYPES.filter(
        (t) => prefs?.channelPrefs[t]?.discord !== false,
      );
      expect(stillOn).toEqual([]);
    });

    it('without quietDms it writes no prefs row (the real companion bot keeps DMs)', async () => {
      const userId = await insertUser({ username: 'demo-b' });
      const res = await testApp.request
        .post('/admin/test/link-discord')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          userId,
          discordId: '123456789012345678',
          username: 'SmokeTestBot',
        });
      expect(res.status).toBe(200);
      expect(await loadPrefs(userId)).toBeUndefined();
    });
  });

  describe('repairSmokeFixtureUsers', () => {
    it('reactivates + unlinks exact harness pairs only', async () => {
      const operator = await insertUser({
        username: 'SmokeOperator',
        discordId: '100000000000001628',
        deactivatedAt: DEACTIVATED,
      });
      const roster = await insertUser({
        username: 'smoke-user-3',
        discordId: '9000000000000000003',
      });
      const realSameId = await insertUser({
        username: 'RealMember',
        discordId: '9000000000000000001',
        deactivatedAt: DEACTIVATED,
      });
      const realSameName = await insertUser({
        username: 'SmokeOperator',
        discordId: '223456789012345678',
        deactivatedAt: DEACTIVATED,
      });
      const plain = await insertUser({
        username: 'left-the-guild',
        deactivatedAt: DEACTIVATED,
      });
      await muteDiscordDms(testApp.db, roster);
      await muteDiscordDms(testApp.db, realSameId);
      cacheAuthUser(roster, '9000000000000000003');
      cacheAuthUser(realSameId, '9000000000000000001');

      const repair = await repairSmokeFixtureUsers(
        testApp.db,
        new Logger('spec'),
      );

      expect(repair.reactivated).toEqual([operator]);
      expect([...repair.unlinked].sort((a, b) => a - b)).toEqual(
        [operator, roster].sort((a, b) => a - b),
      );
      expect(await loadUser(operator)).toMatchObject({
        deactivatedAt: null,
        discordId: null,
      });
      expect(await loadUser(roster)).toMatchObject({
        deactivatedAt: null,
        discordId: null,
      });
      // Non-fixture rows: still deactivated, still linked.
      expect(await loadUser(realSameId)).toMatchObject({
        deactivatedAt: DEACTIVATED,
        discordId: '9000000000000000001',
      });
      expect(await loadUser(realSameName)).toMatchObject({
        deactivatedAt: DEACTIVATED,
        discordId: '223456789012345678',
      });
      expect((await loadUser(plain)).deactivatedAt).toEqual(DEACTIVATED);
      // Fixture row: quietDms mute dropped, stale cached auth user evicted.
      expect(await loadPrefs(roster)).toBeUndefined();
      expect(getCachedAuthUser(roster)).toBeNull();
      // Non-fixture row: prefs and cache untouched.
      expect(await loadPrefs(realSameId)).toBeDefined();
      expect(getCachedAuthUser(realSameId)?.discordId).toBe(
        '9000000000000000001',
      );
    });

    it('never touches a banned row, even one carrying a harness pair', async () => {
      const banned = await insertUser({
        username: 'smoke-user-4',
        discordId: '9000000000000000004',
        deactivatedAt: DEACTIVATED,
        bannedAt: DEACTIVATED,
      });
      await muteDiscordDms(testApp.db, banned);
      const repair = await repairSmokeFixtureUsers(
        testApp.db,
        new Logger('spec'),
      );
      expect(repair.reactivated).toEqual([]);
      expect(repair.unlinked).toEqual([]);
      expect(await loadUser(banned)).toMatchObject({
        deactivatedAt: DEACTIVATED,
        discordId: '9000000000000000004',
      });
      expect(await loadPrefs(banned)).toBeDefined();
    });
  });

  describe('POST /admin/test/reset-to-seed', () => {
    it('reactivates a harness fixture user a previous run left deactivated', async () => {
      const operator = await insertUser({
        username: 'SmokeOperator',
        discordId: '100000000000001628',
        deactivatedAt: DEACTIVATED,
      });
      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(await loadUser(operator)).toMatchObject({
        deactivatedAt: null,
        discordId: null,
      });
    });
  });
}

describe('Demo-test smoke fixture users (ROK-2421)', () =>
  describeSmokeFixtures());
