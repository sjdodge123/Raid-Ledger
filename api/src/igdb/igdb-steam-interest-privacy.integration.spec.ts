/**
 * ROK-2332 — GET /games/:id/interest leaves members who set `show_activity`
 * to false out of the Steam owner/wishlister counts and avatar previews
 * (the member-side "who owns this" reasons), on real SQL.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import { createMemberAndLogin } from '../events/signups.integration.spec-helpers';
import * as schema from '../drizzle/schema';

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function setShowActivity(userId: number, enabled: boolean) {
  await testApp.db
    .insert(schema.userPreferences)
    .values({ userId, key: 'show_activity', value: enabled });
}

async function seedGame(): Promise<number> {
  const [game] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({
        name: 'ROK2332 Shared',
        slug: 'rok2332-shared',
        steamAppId: 9233210,
      })
      .returning({ id: schema.games.id }),
    'seeded game',
  );
  return game.id;
}

async function ownAndWish(userId: number, gameId: number): Promise<void> {
  await testApp.db.insert(schema.gameInterests).values([
    { userId, gameId, source: 'steam_library', playtimeForever: 60 },
    { userId, gameId, source: 'steam_wishlist' },
  ]);
}

function ids(rows: Array<{ id: number }>): number[] {
  return rows.map((r) => r.id);
}

describe('GET /games/:id/interest Steam owners privacy — ROK-2332', () => {
  it('omits an opted-out member from owner/wishlister counts and previews', async () => {
    const hidden = await createMemberAndLogin(
      testApp,
      'hid2332',
      'hid2332@test.local',
    );
    const shown = await createMemberAndLogin(
      testApp,
      'shw2332',
      'shw2332@test.local',
    );
    const viewer = await createMemberAndLogin(
      testApp,
      'vw2332',
      'vw2332@test.local',
    );
    const gameId = await seedGame();
    await ownAndWish(hidden.userId, gameId);
    await ownAndWish(shown.userId, gameId);
    await setShowActivity(hidden.userId, false);
    await setShowActivity(shown.userId, true);

    const res = await testApp.request
      .get(`/games/${gameId}/interest`)
      .set('Authorization', `Bearer ${viewer.token}`);

    expect(res.status).toBe(200);
    expect(res.body.ownerCount).toBe(1);
    expect(ids(res.body.owners)).toEqual([shown.userId]);
    expect(res.body.wishlistedCount).toBe(1);
    expect(ids(res.body.wishlisters)).toEqual([shown.userId]);
  });

  it('lists a member with no preference set (default is shared)', async () => {
    const owner = await createMemberAndLogin(
      testApp,
      'own2332',
      'own2332@test.local',
    );
    const viewer = await createMemberAndLogin(
      testApp,
      'vx2332',
      'vx2332@test.local',
    );
    const gameId = await seedGame();
    await ownAndWish(owner.userId, gameId);

    const res = await testApp.request
      .get(`/games/${gameId}/interest`)
      .set('Authorization', `Bearer ${viewer.token}`);

    expect(res.status).toBe(200);
    expect(res.body.ownerCount).toBe(1);
    expect(ids(res.body.owners)).toEqual([owner.userId]);
  });
});
