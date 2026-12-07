/**
 * ROK-2415 — the server-derived Twitch redirect URL shown on the IGDB /
 * Twitch panel (`GET /admin/settings/igdb/twitch-redirect-uri`, AC1), over
 * HTTP, real DB. A core admin route: it answers with the twitch plugin off.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import { signTestAccessToken } from '../common/testing/sign-test-access-token';
import * as schema from '../drizzle/schema';
import { SETTING_KEYS } from '../drizzle/schema/app-settings';
import { SettingsService } from '../settings/settings.service';
import { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';

const REDIRECT = '/admin/settings/igdb/twitch-redirect-uri';
const EXPECTED = 'https://x.test/api/auth/twitch/link/callback';

let testApp: TestApp;
let adminToken: string;
let memberToken: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const getRedirect = (t = adminToken) =>
  testApp.request.get(REDIRECT).set(auth(t));

async function makeMember(name: string): Promise<string> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `local:${name}`, username: name, role: 'member' })
      .returning({ id: schema.users.id }),
    `user ${name}`,
  );
  return signTestAccessToken(testApp, { sub: u.id, username: name });
}

async function setPluginActive(active: boolean): Promise<void> {
  const res = await testApp.request
    .post(`/admin/plugins/twitch/${active ? 'activate' : 'deactivate'}`)
    .set(auth(adminToken));
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('twitch');
  await registry.activate('twitch');
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  memberToken = await makeMember('rok2415-member');
  await testApp.app
    .get(SettingsService)
    .set(
      SETTING_KEYS.DISCORD_CALLBACK_URL,
      'https://x.test/api/auth/discord/callback',
    );
});

describe('twitch redirect URI (AC1)', () => {
  it('derives the link callback from the saved Discord callback URL', async () => {
    const res = await getRedirect();
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status: 200,
      body: { redirectUri: EXPECTED },
    });
  });

  it('a member → 403; the admin positive control → 200', async () => {
    expect((await getRedirect(memberToken)).status).toBe(403);
    expect((await getRedirect()).status).toBe(200);
  });

  it('no JWT → 401', async () => {
    expect((await testApp.request.get(REDIRECT)).status).toBe(401);
  });

  it('still answers with the twitch plugin inactive (setup info)', async () => {
    await setPluginActive(false);
    try {
      const res = await getRedirect();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ redirectUri: EXPECTED });
    } finally {
      await setPluginActive(true);
    }
  });
});
