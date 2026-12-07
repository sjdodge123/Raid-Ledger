/**
 * ROK-2410 — the poll tick feeding `GET /plugins/twitch/live`, against a real
 * DB and the harness Redis. Helix and the token endpoint are mocked with
 * `jest.spyOn(global, 'fetch')`; the credential state is pinned per test by
 * stubbing `TwitchAppTokenService.resolveCredentials`, so the result does not
 * depend on whether the environment carries IGDB/Twitch keys.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import type Redis from 'ioredis';
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import { SettingsService } from '../../../settings/settings.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { TwitchAppTokenService } from './twitch-app-token.service';
import * as mapHelpers from './twitch-live-map.helpers';
import { TwitchLivePollService } from './twitch-live-poll.service';
import {
  TWITCH_LIVE_FIXTURE_KEY,
  TWITCH_LIVE_KEY,
  TWITCH_LIVE_LOCK_KEY,
} from './twitch-live.constants';

const LIVE = '/plugins/twitch/live';
const FIXTURE = '/admin/test/twitch/live';
const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

let testApp: TestApp;
let redis: Redis;
let adminToken: string;
let alice: { id: number; token: string };
let bob: { id: number; token: string };
let fetchSpy: jest.SpyInstance;
/** Helix `/streams` answers with these until a test changes them. */
let liveStreams: object[] = [];

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function makeUser(name: string) {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, role: 'member' })
      .returning({ id: schema.users.id }),
    `user ${name}`,
  );
  return {
    id: u.id,
    token: await signTestAccessToken(testApp, { sub: u.id, username: name }),
  };
}

async function linkTwitch(userId: number, handle: string): Promise<void> {
  await testApp.db
    .insert(schema.userStreamLinks)
    .values({ userId, platform: 'twitch', handle });
}

function helixStream(login: string, streamId: string) {
  return {
    id: streamId,
    user_id: `tw-${login}`,
    user_login: login,
    user_name: login.toUpperCase(),
    game_name: 'Valheim',
    title: 'raid night',
    type: 'live',
    started_at: '2026-12-05T18:00:00Z',
  };
}

function fakeFetch(url: string | URL | Request): Promise<Response> {
  const href = url instanceof Request ? url.url : String(url);
  const body = href.startsWith('https://id.twitch.tv/')
    ? { access_token: 'app-token', expires_in: 3600, token_type: 'bearer' }
    : { data: liveStreams };
  return Promise.resolve(Response.json(body));
}

function setCredentials(present: boolean): void {
  jest
    .spyOn(testApp.app.get(TwitchAppTokenService), 'resolveCredentials')
    .mockResolvedValue(
      present ? { clientId: 'cid', clientSecret: 'secret' } : null,
    );
}

async function setDemoMode(on: boolean): Promise<void> {
  process.env.DEMO_MODE = on ? 'true' : 'false';
  await testApp.app.get(SettingsService).setDemoMode(on);
}

const tick = () => testApp.app.get(TwitchLivePollService).runTick();

async function getLive(token: string) {
  const res = await testApp.request.get(LIVE).set(auth(token));
  return { status: res.status, body: res.body as unknown };
}

beforeAll(async () => {
  testApp = await getTestApp();
  redis = testApp.app.get<Redis>(REDIS_CLIENT);
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  await redis.del(
    TWITCH_LIVE_KEY,
    TWITCH_LIVE_LOCK_KEY,
    TWITCH_LIVE_FIXTURE_KEY,
  );
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('twitch');
  await registry.activate('twitch');
  testApp.app.get(TwitchAppTokenService).invalidate();
  liveStreams = [];
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(fakeFetch);
  await setDemoMode(false);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  alice = await makeUser('live-alice');
  bob = await makeUser('live-bob');
});

afterEach(async () => {
  jest.restoreAllMocks();
  await testApp.app.get(SettingsService).setDemoMode(false);
  if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
});

describe('GET /plugins/twitch/live after a poll tick (AC3)', () => {
  it('Given credentials and Helix live for Alice, Then the route returns her with the Helix login URL', async () => {
    setCredentials(true);
    await linkTwitch(alice.id, 'alicestreams');
    liveStreams = [helixStream('alicestreams', 's1')];
    expect(await tick()).toMatchObject({ status: 'ran', live: 1 });
    expect(await getLive(bob.token)).toEqual({
      status: 200,
      body: {
        enabled: true,
        data: [{ userId: alice.id, url: 'https://www.twitch.tv/alicestreams' }],
      },
    });
  });

  it('Given the next tick Helix omits Alice, Then the route omits her', async () => {
    setCredentials(true);
    await linkTwitch(alice.id, 'alicestreams');
    liveStreams = [helixStream('alicestreams', 's1')];
    await tick();
    liveStreams = [];
    expect(await tick()).toMatchObject({ status: 'ran', live: 0 });
    expect(await getLive(bob.token)).toEqual({
      status: 200,
      body: { enabled: true, data: [] },
    });
  });

  it('a user deactivated since the last tick is dropped by the route', async () => {
    setCredentials(true);
    await linkTwitch(alice.id, 'alicestreams');
    liveStreams = [helixStream('alicestreams', 's1')];
    await tick();
    await testApp.db
      .update(schema.users)
      .set({ deactivatedAt: new Date() })
      .where(eq(schema.users.id, alice.id));
    expect(await getLive(bob.token)).toEqual({
      status: 200,
      body: { enabled: true, data: [] },
    });
  });
});

describe('GET /plugins/twitch/live when tracking is off (AC4)', () => {
  it('Given the plugin deactivated, Then { enabled:false, data:[] } even with a live set in Redis', async () => {
    setCredentials(true);
    await linkTwitch(alice.id, 'alicestreams');
    liveStreams = [helixStream('alicestreams', 's1')];
    await tick();
    await testApp.app.get(PluginRegistryService).deactivate('twitch');
    expect(await getLive(bob.token)).toEqual({
      status: 200,
      body: { enabled: false, data: [] },
    });
  });

  it('Given no credentials, Then the tick calls no fetch and the route is off', async () => {
    setCredentials(false);
    await linkTwitch(alice.id, 'alicestreams');
    liveStreams = [helixStream('alicestreams', 's1')];
    expect(await tick()).toEqual({ status: 'no-credentials' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await getLive(bob.token)).toEqual({
      status: 200,
      body: { enabled: false, data: [] },
    });
  });
});

async function seedFixture(userId: number, live: boolean, login: string) {
  const res = await testApp.request
    .post(FIXTURE)
    .set(auth(adminToken))
    .send({ userId, live, login });
  return res.status;
}

describe('DEMO_MODE live fixture (POST /admin/test/twitch/live)', () => {
  it('DEMO on, no credentials: a fixture entry makes the route enabled with that user', async () => {
    setCredentials(false);
    await setDemoMode(true);
    expect(await seedFixture(bob.id, true, 'BobLive')).toBe(200);
    expect(await getLive(alice.token)).toEqual({
      status: 200,
      body: {
        enabled: true,
        data: [{ userId: bob.id, url: 'https://www.twitch.tv/boblive' }],
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('DEMO on, credentials: the fixture merges with the polled set; live:false removes it', async () => {
    setCredentials(true);
    await setDemoMode(true);
    await linkTwitch(alice.id, 'alicestreams');
    liveStreams = [helixStream('alicestreams', 's1')];
    await tick();
    await seedFixture(bob.id, true, 'boblive');
    const merged = await getLive(alice.token);
    expect(merged.body).toEqual({
      enabled: true,
      data: [
        { userId: alice.id, url: 'https://www.twitch.tv/alicestreams' },
        { userId: bob.id, url: 'https://www.twitch.tv/boblive' },
      ],
    });
    await seedFixture(bob.id, false, 'boblive');
    expect((await getLive(alice.token)).body).toEqual({
      enabled: true,
      data: [{ userId: alice.id, url: 'https://www.twitch.tv/alicestreams' }],
    });
  });

  it('the fixture re-activates a deactivated plugin', async () => {
    setCredentials(false);
    await setDemoMode(true);
    await testApp.app.get(PluginRegistryService).deactivate('twitch');
    await seedFixture(bob.id, true, 'boblive');
    expect(testApp.app.get(PluginRegistryService).isActive('twitch')).toBe(
      true,
    );
  });

  it('DEMO off: the POST is refused and a fixture already in Redis is ignored', async () => {
    setCredentials(false);
    expect(await seedFixture(bob.id, true, 'boblive')).toBe(403);
    await redis.hset(TWITCH_LIVE_FIXTURE_KEY, { [String(bob.id)]: 'boblive' });
    expect(await getLive(alice.token)).toEqual({
      status: 200,
      body: { enabled: false, data: [] },
    });
  });
});

describe('verified rename follow-up (ROK-2411)', () => {
  const ORIGINAL_ID = 'tw-newname';

  async function seedVerified(): Promise<void> {
    await testApp.db.insert(schema.userStreamLinks).values({
      userId: alice.id,
      platform: 'twitch',
      handle: 'oldname',
      twitchUserId: ORIGINAL_ID,
      verifiedAt: new Date('2026-12-01T10:00:00Z'),
    });
  }

  async function aliceRow() {
    const [row] = nonEmpty(
      await testApp.db
        .select({
          handle: schema.userStreamLinks.handle,
          twitchUserId: schema.userStreamLinks.twitchUserId,
        })
        .from(schema.userStreamLinks)
        .where(eq(schema.userStreamLinks.userId, alice.id)),
      'alice twitch row',
    );
    return row;
  }

  /** Change the row's twitch_user_id after the tick read it, before the rename. */
  function changeIdMidTick(next: string | null): void {
    const load = mapHelpers.loadTwitchLinkRows;
    jest
      .spyOn(mapHelpers, 'loadTwitchLinkRows')
      .mockImplementation(async (db) => {
        const rows = await load(db);
        await testApp.db
          .update(schema.userStreamLinks)
          .set({ twitchUserId: next, verifiedAt: next ? new Date() : null })
          .where(eq(schema.userStreamLinks.userId, alice.id));
        return rows;
      });
  }

  beforeEach(() => {
    setCredentials(true);
    liveStreams = [helixStream('newname', 's-rename')];
  });

  it('a verified channel renamed on Twitch: the tick follows it', async () => {
    await seedVerified();
    await tick();
    expect(await aliceRow()).toEqual({
      handle: 'newname',
      twitchUserId: ORIGINAL_ID,
    });
  });

  it('a row re-verified to another Twitch id between read and rename keeps its handle', async () => {
    await seedVerified();
    changeIdMidTick('tw-someoneelse');
    await tick();
    expect(await aliceRow()).toEqual({
      handle: 'oldname',
      twitchUserId: 'tw-someoneelse',
    });
  });

  it('a row unlinked between read and rename keeps its handle', async () => {
    await seedVerified();
    changeIdMidTick(null);
    await tick();
    expect(await aliceRow()).toEqual({ handle: 'oldname', twitchUserId: null });
  });
});
