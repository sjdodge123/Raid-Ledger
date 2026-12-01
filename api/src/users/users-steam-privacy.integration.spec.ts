/**
 * ROK-2332 — a member's Steam library, wishlist and hearted-game playtime
 * require sign-in and honour the `show_activity` opt-out on real SQL.
 *
 * Operator ruling 2026-11-25: sign-in required, `show_activity=false` hides
 * playtime/library from other members, no new flag. Response convention
 * follows ROK-2377 #35 (taste profile): the contract shape is kept and the
 * activity data is emptied (library/wishlist `[]`, hearted
 * `playtimeSeconds: null`); the owner and admins still see everything.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import { createMemberAndLogin } from '../events/signups.integration.spec-helpers';
import * as schema from '../drizzle/schema';

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

const PLAYTIME_MINUTES = 120;
const PLAYTIME_SECONDS = PLAYTIME_MINUTES * 60;

interface World {
  targetId: number;
  targetToken: string;
  viewerToken: string;
}

async function setShowActivity(userId: number, enabled: boolean) {
  await testApp.db
    .insert(schema.userPreferences)
    .values({ userId, key: 'show_activity', value: enabled })
    .onConflictDoUpdate({
      target: [schema.userPreferences.userId, schema.userPreferences.key],
      set: { value: enabled },
    });
}

async function seedGames(): Promise<{ owned: number; wished: number }> {
  const [owned, wished] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values([
        { name: 'ROK2332 Owned', slug: 'rok2332-owned', steamAppId: 9233201 },
        { name: 'ROK2332 Wished', slug: 'rok2332-wished', steamAppId: 9233202 },
      ])
      .returning({ id: schema.games.id }),
    'seeded games',
  );
  if (!wished) throw new Error('expected two seeded games');
  return { owned: owned.id, wished: wished.id };
}

/** Target owns + hearts one game (120 min) and wishlists another. */
async function seedWorld(showActivity: boolean | null): Promise<World> {
  const target = await createMemberAndLogin(
    testApp,
    'st2332',
    'st2332@test.local',
  );
  const viewer = await createMemberAndLogin(
    testApp,
    'sv2332',
    'sv2332@test.local',
  );
  const { owned, wished } = await seedGames();
  await testApp.db.insert(schema.gameInterests).values([
    {
      userId: target.userId,
      gameId: owned,
      source: 'steam_library',
      playtimeForever: PLAYTIME_MINUTES,
      playtime2weeks: 30,
    },
    { userId: target.userId, gameId: owned, source: 'manual' },
    { userId: target.userId, gameId: wished, source: 'steam_wishlist' },
  ]);
  if (showActivity !== null) await setShowActivity(target.userId, showActivity);
  return {
    targetId: target.userId,
    targetToken: target.token,
    viewerToken: viewer.token,
  };
}

function get(path: string, token: string) {
  return testApp.request.get(path).set('Authorization', `Bearer ${token}`);
}

/** Asserts every activity-derived field is visible to `token`. */
async function expectVisible(w: World, token: string): Promise<void> {
  const lib = await get(`/users/${w.targetId}/steam-library`, token);
  expect(lib.status).toBe(200);
  expect(lib.body.meta.total).toBe(1);
  expect(lib.body.data[0]?.playtimeSeconds).toBe(PLAYTIME_SECONDS);
  const wish = await get(`/users/${w.targetId}/steam-wishlist`, token);
  expect(wish.status).toBe(200);
  expect(wish.body.meta.total).toBe(1);
  const hearts = await get(`/users/${w.targetId}/hearted-games`, token);
  expect(hearts.status).toBe(200);
  expect(hearts.body.data[0]?.playtimeSeconds).toBe(PLAYTIME_SECONDS);
}

describe('Steam library/wishlist/hearted privacy — ROK-2332', () => {
  describe.each(['hearted-games', 'steam-library', 'steam-wishlist'])(
    'GET /users/:id/%s',
    (suffix) => {
      it('returns 401 to an anonymous viewer', async () => {
        const w = await seedWorld(true);
        const res = await testApp.request.get(`/users/${w.targetId}/${suffix}`);
        expect(res.status).toBe(401);
      });
    },
  );

  it('hides library, wishlist and hearted playtime from another member when opted out', async () => {
    const w = await seedWorld(false);
    const lib = await get(`/users/${w.targetId}/steam-library`, w.viewerToken);
    expect(lib.status).toBe(200);
    expect(lib.body).toEqual({
      data: [],
      meta: { total: 0, page: 1, limit: expect.any(Number), hasMore: false },
    });
    const wish = await get(
      `/users/${w.targetId}/steam-wishlist`,
      w.viewerToken,
    );
    expect(wish.status).toBe(200);
    expect(wish.body.data).toEqual([]);
    expect(wish.body.meta.total).toBe(0);
    const hearts = await get(
      `/users/${w.targetId}/hearted-games`,
      w.viewerToken,
    );
    expect(hearts.status).toBe(200);
    expect(hearts.body.meta.total).toBe(1);
    expect(hearts.body.data[0]?.playtimeSeconds).toBeNull();
  });

  it('shows everything to another member when the target opted in', async () => {
    const w = await seedWorld(true);
    await expectVisible(w, w.viewerToken);
  });

  it('shows everything to another member when no preference is set', async () => {
    const w = await seedWorld(null);
    await expectVisible(w, w.viewerToken);
  });

  it('still shows the owner their own data when opted out', async () => {
    const w = await seedWorld(false);
    await expectVisible(w, w.targetToken);
  });

  it('still shows an admin the data when the target opted out', async () => {
    const w = await seedWorld(false);
    await expectVisible(w, adminToken);
  });
});
