/**
 * ROK-2410 — streaming links + the signed-in live route, HTTP only.
 *
 * TDD (written before the implementation): these specs reach the new routes
 * only through supertest, never by importing twitch source files, so they
 * compile before the plugin exists and fail on their own status/body
 * assertions until it does.
 *
 * Covers AC1 (add / change / remove, clear 400 message), AC2 (another member
 * reads the links; signed out → 401 on the per-user and live routes) and the
 * HTTP-visible parts of AC4 / AC5 (no credentials → `{ enabled:false }`; link
 * CRUD still works with the plugin deactivated). The poll-tick / live-set
 * integration spec is lane C's (it needs classes that do not exist yet).
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate, no manual `closeTestApp()`.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import { signTestAccessToken } from '../../common/testing/sign-test-access-token';
import * as schema from '../../drizzle/schema';
import { PluginRegistryService } from '../plugin-host/plugin-registry.service';
import { TwitchAppTokenService } from './live/twitch-app-token.service';

const BASE = '/plugins/twitch';
const ME = `${BASE}/stream-links/me`;

let testApp: TestApp;
let adminToken: string;
let alice: { id: number; token: string };
let bob: { id: number; token: string };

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

/** One response as `{ status, body }` so a failure diff shows both. */
async function put(token: string, platform: string, handle: string) {
  const res = await testApp.request
    .put(`${ME}/${platform}`)
    .set(auth(token))
    .send({ handle });
  return { status: res.status, body: res.body as unknown };
}

async function getLinks(token: string, path: string) {
  const res = await testApp.request.get(path).set(auth(token));
  return { status: res.status, body: res.body as unknown };
}

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  alice = await makeUser('stream-alice');
  bob = await makeUser('stream-bob');
});

describe('PUT /plugins/twitch/stream-links/me/:platform (AC1)', () => {
  it('a pasted Twitch URL is stored as the lowercase handle with a server-built URL', async () => {
    expect(
      await put(alice.token, 'twitch', 'https://twitch.tv/Ninja'),
    ).toMatchObject({
      status: 200,
      body: {
        platform: 'twitch',
        handle: 'ninja',
        url: 'https://www.twitch.tv/ninja',
        verified: false,
        verifiedAt: null,
        announceOptIn: false,
      },
    });
  });

  it('a second PUT with a new handle updates the row (one row per platform)', async () => {
    await put(alice.token, 'twitch', 'ninja');
    await put(alice.token, 'twitch', 'shroud');
    expect(await getLinks(alice.token, ME)).toEqual({
      status: 200,
      body: {
        data: [
          expect.objectContaining({
            platform: 'twitch',
            handle: 'shroud',
            url: 'https://www.twitch.tv/shroud',
          }),
        ],
      },
    });
  });

  it('YouTube @handle and Kick handle get their platform URLs; GET me orders twitch, youtube, kick', async () => {
    await put(alice.token, 'kick', 'Trainwreck_TV');
    await put(alice.token, 'youtube', '@SomeChannel');
    await put(alice.token, 'twitch', 'ninja');
    const res = await getLinks(alice.token, ME);
    expect(res).toMatchObject({
      status: 200,
      body: {
        data: [
          {
            platform: 'twitch',
            handle: 'ninja',
            url: 'https://www.twitch.tv/ninja',
          },
          {
            platform: 'youtube',
            handle: '@SomeChannel',
            url: 'https://www.youtube.com/@SomeChannel',
          },
          {
            platform: 'kick',
            handle: 'trainwreck_tv',
            url: 'https://kick.com/trainwreck_tv',
          },
        ],
      },
    });
  });

  it('an invalid Kick handle is a 400 with a Kick message, and nothing is stored', async () => {
    const res = await put(alice.token, 'kick', 'bad name');
    expect(res).toMatchObject({
      status: 400,
      body: { message: expect.stringMatching(/Kick/) },
    });
    expect(await getLinks(alice.token, ME)).toEqual({
      status: 200,
      body: { data: [] },
    });
  });

  it.each([
    ['javascript: URL', 'twitch', 'javascript:alert(1)'],
    ['foreign host', 'twitch', 'https://evil.example/ninja'],
    ['twitch.tv with no name', 'twitch', 'https://twitch.tv/'],
  ])('rejects a %s with 400', async (_label, platform, handle) => {
    expect((await put(alice.token, platform, handle)).status).toBe(400);
  });

  it('an unknown platform is a 400', async () => {
    expect((await put(alice.token, 'vimeo', 'ninja')).status).toBe(400);
  });
});

describe('DELETE /plugins/twitch/stream-links/me/:platform (AC1)', () => {
  it('removes an existing row → 204, and the link is gone', async () => {
    await put(alice.token, 'twitch', 'ninja');
    const res = await testApp.request
      .delete(`${ME}/twitch`)
      .set(auth(alice.token));
    expect(res.status).toBe(204);
    expect(await getLinks(alice.token, ME)).toEqual({
      status: 200,
      body: { data: [] },
    });
  });

  it('is idempotent: DELETE youtube with no row → 204', async () => {
    const res = await testApp.request
      .delete(`${ME}/youtube`)
      .set(auth(alice.token));
    expect(res.status).toBe(204);
  });
});

describe('GET /plugins/twitch/stream-links/users/:userId (AC2)', () => {
  it("another signed-in member sees the user's links", async () => {
    await put(alice.token, 'twitch', 'ninja');
    await put(alice.token, 'youtube', '@SomeChannel');
    expect(
      await getLinks(bob.token, `${BASE}/stream-links/users/${alice.id}`),
    ).toMatchObject({
      status: 200,
      body: {
        data: [
          {
            platform: 'twitch',
            handle: 'ninja',
            url: 'https://www.twitch.tv/ninja',
            verified: false,
          },
          { platform: 'youtube', handle: '@SomeChannel', verified: false },
        ],
      },
    });
  });

  it('an unknown user id is a 404 (while a real user id is a 200)', async () => {
    const known = await getLinks(
      bob.token,
      `${BASE}/stream-links/users/${alice.id}`,
    );
    const unknown = await getLinks(
      bob.token,
      `${BASE}/stream-links/users/999999`,
    );
    expect([known.status, unknown.status]).toEqual([200, 404]);
  });

  it('a deactivated (or banned) user is a 404 to a member and a 200 to an admin', async () => {
    await put(alice.token, 'twitch', 'ninja');
    await testApp.db
      .update(schema.users)
      .set({ deactivatedAt: new Date() })
      .where(eq(schema.users.id, alice.id));
    const path = `${BASE}/stream-links/users/${alice.id}`;
    const member = await getLinks(bob.token, path);
    const admin = await getLinks(adminToken, path);
    expect([member.status, admin.status]).toEqual([404, 200]);
    expect(admin.body).toMatchObject({
      data: [{ platform: 'twitch', handle: 'ninja' }],
    });
  });

  it('signed out → 401 on the per-user route and on GET me', async () => {
    const perUser = await testApp.request.get(
      `${BASE}/stream-links/users/${alice.id}`,
    );
    const me = await testApp.request.get(ME);
    const write = await testApp.request
      .put(`${ME}/twitch`)
      .send({ handle: 'ninja' });
    expect([perUser.status, me.status, write.status]).toEqual([401, 401, 401]);
  });
});

describe('GET /plugins/twitch/live (AC2, AC4)', () => {
  it('signed out → 401', async () => {
    expect((await testApp.request.get(`${BASE}/live`)).status).toBe(401);
  });

  it('with no Twitch credentials configured → { enabled:false, data:[] }', async () => {
    // Setup: the plugin is installed AND active, so only the credentials gate
    // can answer enabled:false (truncateAllTables wiped `plugins`).
    const registry = testApp.app.get(PluginRegistryService);
    await registry.ensureInstalled('twitch');
    await registry.activate('twitch');
    const tokens = testApp.app.get(TwitchAppTokenService);
    tokens.invalidate();
    // Pin "no credentials" whatever keys the env carries.
    const spy = jest
      .spyOn(tokens, 'resolveCredentials')
      .mockResolvedValue(null);
    try {
      expect(registry.isActive('twitch')).toBe(true);
      expect(await getLinks(alice.token, `${BASE}/live`)).toEqual({
        status: 200,
        body: { enabled: false, data: [] },
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('account deletion (AC5)', () => {
  it('self-delete through DELETE /users/me leaves no stream-link rows for that user', async () => {
    await put(alice.token, 'twitch', 'ninja');
    await put(alice.token, 'kick', 'trainwreck_tv');
    const links = () =>
      testApp.db
        .select({ id: schema.userStreamLinks.id })
        .from(schema.userStreamLinks)
        .where(eq(schema.userStreamLinks.userId, alice.id));
    expect(await links()).toHaveLength(2);
    const res = await testApp.request
      .delete('/users/me')
      .set(auth(alice.token))
      .send({ confirmName: 'stream-alice' });
    expect(res.status).toBe(204);
    expect(await links()).toEqual([]);
  });
});

describe('plugin deactivated (AC4 / AC5)', () => {
  it('link add and remove still work while the twitch plugin is inactive', async () => {
    // Setup (lane C2): truncateAllTables wiped `plugins`; install it first.
    await testApp.app.get(PluginRegistryService).ensureInstalled('twitch');
    const off = await testApp.request
      .post('/admin/plugins/twitch/deactivate')
      .set(auth(adminToken));
    try {
      expect(off.status).toBe(200);
      expect(await put(alice.token, 'twitch', 'ninja')).toMatchObject({
        status: 200,
        body: { handle: 'ninja' },
      });
      const del = await testApp.request
        .delete(`${ME}/twitch`)
        .set(auth(alice.token));
      expect(del.status).toBe(204);
      expect(await getLinks(alice.token, ME)).toEqual({
        status: 200,
        body: { data: [] },
      });
      expect(await getLinks(alice.token, `${BASE}/live`)).toEqual({
        status: 200,
        body: { enabled: false, data: [] },
      });
    } finally {
      await testApp.request
        .post('/admin/plugins/twitch/activate')
        .set(auth(adminToken));
    }
  });
});
