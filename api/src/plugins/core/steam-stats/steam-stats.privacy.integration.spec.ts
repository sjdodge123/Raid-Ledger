/**
 * ROK-2332 — hub Steam stats (`GET /hubs/:guildId/steam-stats`) leave out
 * the hub-game playtime of a member who turned `show_activity` off. The
 * member themself and admins still see it; achievements are unaffected.
 */
import {
  SteamHubStatsResponseSchema,
  type SteamHubStatsResponse,
} from '@raid-ledger/contract';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { truncateAllTables } from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';

const BG3 = 1086940;
let testApp: TestApp;

interface Who {
  id: number;
  token: string;
}

async function makeUser(
  name: string,
  steamId: string,
  role: 'member' | 'admin' = 'member',
): Promise<Who> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, steamId, role })
      .returning({ id: schema.users.id }),
    `user ${name}`,
  );
  const token = await signTestAccessToken(testApp, {
    sub: u.id,
    username: name,
  });
  return { id: u.id, token };
}

async function makeHub(): Promise<{ hub: number; gameId: number }> {
  const [g] = nonEmpty(
    await testApp.db
      .insert(schema.games)
      .values({ name: 'bg3-privacy', slug: 'bg3-privacy', steamAppId: BG3 })
      .returning({ id: schema.games.id }),
    'game',
  );
  const [h] = nonEmpty(
    await testApp.db
      .insert(schema.guilds)
      .values({
        gameId: g.id,
        kind: 'game_community',
        region: 'community',
        source: 'community',
        name: 'Privacy Crew',
        nameKey: 'privacy crew',
        status: 'active',
      })
      .returning({ id: schema.guilds.id }),
    'hub',
  );
  return { hub: h.id, gameId: g.id };
}

async function read(
  hub: number,
  who: Who,
): Promise<Map<number, number | null>> {
  const res = await testApp.request
    .get(`/hubs/${hub}/steam-stats`)
    .set('Authorization', `Bearer ${who.token}`);
  expect(res.status).toBe(200);
  const body: SteamHubStatsResponse = SteamHubStatsResponseSchema.parse(
    res.body,
  );
  if (!body.available) throw new Error('expected available: true');
  return new Map(body.members.map((m) => [m.userId, m.playtimeMinutes]));
}

let hub: number;
let hidden: Who;
let shown: Who;

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  const world = await makeHub();
  hub = world.hub;
  // 765611990… ids stay clear of the DEMO seed's fakeSteamId range.
  hidden = await makeUser('priv-hidden', '76561199000000201');
  shown = await makeUser('priv-shown', '76561199000000202');
  for (const who of [hidden, shown]) {
    await testApp.db
      .insert(schema.hubCommunityMembers)
      .values({ guildId: hub, userId: who.id, role: 'member' });
  }
  await testApp.db.insert(schema.gameInterests).values([
    {
      userId: hidden.id,
      gameId: world.gameId,
      source: 'steam_library',
      playtimeForever: 500,
    },
    {
      userId: shown.id,
      gameId: world.gameId,
      source: 'steam_library',
      playtimeForever: 77,
    },
  ]);
  await testApp.db
    .insert(schema.userPreferences)
    .values({ userId: hidden.id, key: 'show_activity', value: false });
});

describe('GET /hubs/:guildId/steam-stats show_activity — ROK-2332', () => {
  it('hides an opted-out member playtime from another member', async () => {
    const rows = await read(hub, shown);
    expect(rows.has(hidden.id)).toBe(true);
    expect(rows.get(hidden.id)).toBeNull();
    expect(rows.get(shown.id)).toBe(77);
  });

  it('shows the opted-out member their own playtime', async () => {
    const rows = await read(hub, hidden);
    expect(rows.get(hidden.id)).toBe(500);
  });

  it('shows an admin the opted-out member playtime', async () => {
    const admin = await makeUser('priv-admin', '76561199000000203', 'admin');
    const rows = await read(hub, admin);
    expect(rows.get(hidden.id)).toBe(500);
  });
});
