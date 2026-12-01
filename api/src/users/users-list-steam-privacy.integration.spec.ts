/**
 * ROK-2332 — `GET /users?gameId=…` with a filter that reads Steam data
 * (`sources=steam_library|steam_wishlist`, `playtimeMin`, `playHistory`)
 * needs a signed-in member and leaves out members whose `show_activity`
 * is off. Admins see everyone; a member always sees themself. Without
 * those filters the player list behaves as before.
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

interface World {
  gameId: number;
  hiddenToken: string;
  viewerToken: string;
}

async function seedWorld(): Promise<World> {
  const hidden = await createMemberAndLogin(
    testApp,
    'lh2332',
    'lh2332@test.local',
  );
  const shown = await createMemberAndLogin(
    testApp,
    'ls2332',
    'ls2332@test.local',
  );
  const viewer = await createMemberAndLogin(
    testApp,
    'lv2332',
    'lv2332@test.local',
  );
  const [game] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({ name: 'ROK2332 List', slug: 'rok2332-list' })
      .returning({ id: schema.games.id }),
    'seeded game',
  );
  const interest = {
    gameId: game.id,
    playtimeForever: 300,
    playtime2weeks: 60,
  };
  await testApp.db.insert(schema.gameInterests).values([
    { ...interest, userId: hidden.userId, source: 'steam_library' },
    { ...interest, userId: shown.userId, source: 'steam_library' },
    { gameId: game.id, userId: hidden.userId, source: 'manual' },
    { gameId: game.id, userId: shown.userId, source: 'manual' },
  ]);
  await testApp.db
    .insert(schema.userPreferences)
    .values({ userId: hidden.userId, key: 'show_activity', value: false });
  return {
    gameId: game.id,
    hiddenToken: hidden.token,
    viewerToken: viewer.token,
  };
}

const STEAM_FILTERS = [
  'sources=steam_library',
  'sources=steam_wishlist',
  'playtimeMin=1',
  'playHistory=played_ever',
];

async function usernames(path: string, token: string): Promise<string[]> {
  const res = await testApp.request
    .get(path)
    .set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  const data = res.body.data as Array<{ username: string }>;
  return data.map((u) => u.username).sort();
}

describe('GET /users Steam filters — ROK-2332', () => {
  it.each(STEAM_FILTERS)(
    'returns 401 to an anonymous viewer (%s)',
    async (q) => {
      const w = await seedWorld();
      const res = await testApp.request.get(`/users?gameId=${w.gameId}&${q}`);
      expect(res.status).toBe(401);
    },
  );

  // Playtime filters alone keep the heart-source default (no steam_library
  // rows), so they name the source to return rows (TECH-DEBT-BACKLOG).
  it.each([
    'sources=steam_library',
    'sources=steam_library&playtimeMin=100',
    'sources=steam_library&playHistory=played_recently',
  ])('leaves an opted-out member out for another member (%s)', async (q) => {
    const w = await seedWorld();
    const path = `/users?gameId=${w.gameId}&${q}`;
    expect(await usernames(path, w.viewerToken)).toEqual(['ls2332']);
  });

  it('includes the opted-out member for an admin', async () => {
    const w = await seedWorld();
    const path = `/users?gameId=${w.gameId}&sources=steam_library`;
    expect(await usernames(path, adminToken)).toEqual(['lh2332', 'ls2332']);
  });

  it('includes the opted-out member when they list themself', async () => {
    const w = await seedWorld();
    const path = `/users?gameId=${w.gameId}&sources=steam_library&playtimeMin=100`;
    expect(await usernames(path, w.hiddenToken)).toEqual(['lh2332', 'ls2332']);
  });

  it('leaves the heart list unchanged without a Steam filter', async () => {
    const w = await seedWorld();
    const anon = await testApp.request.get(`/users?gameId=${w.gameId}`);
    expect(anon.status).toBe(200);
    expect(anon.body.meta.total).toBe(2);
    const path = `/users?gameId=${w.gameId}&playHistory=any`;
    expect(await usernames(path, w.viewerToken)).toEqual(['lh2332', 'ls2332']);
    const plain = await testApp.request.get('/users');
    expect(plain.status).toBe(200);
  });
});
