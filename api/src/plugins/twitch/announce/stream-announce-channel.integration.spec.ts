/**
 * ROK-2415 — the admin "Stream Announcements Channel" setting
 * (`GET/PUT /plugins/twitch/admin/stream-announce-channel`, AC2), over HTTP,
 * real DB. The redirect URL (AC1) is a core admin route now — see
 * `admin/twitch-redirect-uri.controller.integration.spec.ts`.
 *
 * TDD: written before the routes exist. Routes are string literals, so the
 * file compiles today and fails on its own status / body assertions until
 * the dev lane lands. Every "refused" case carries a positive control so a
 * missing route (404) cannot satisfy it.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';

const CHANNEL = '/plugins/twitch/admin/stream-announce-channel';
const SNOWFLAKE = '123456789012345678';

let testApp: TestApp;
let adminToken: string;
let memberToken: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const getChannel = (t = adminToken) =>
  testApp.request.get(CHANNEL).set(auth(t));
const putChannel = (body: Record<string, unknown>, t = adminToken) =>
  testApp.request.put(CHANNEL).set(auth(t)).send(body);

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
});

describe('stream announce channel setting (AC2)', () => {
  it('GET with nothing set → 200 { channelId: null }', async () => {
    const res = await getChannel();
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status: 200,
      body: { channelId: null },
    });
  });

  it('PUT a snowflake → 200 { success, channelId }; GET returns it', async () => {
    const put = await putChannel({ channelId: SNOWFLAKE });
    expect({ status: put.status, body: put.body as unknown }).toEqual({
      status: 200,
      body: { success: true, channelId: SNOWFLAKE },
    });

    const res = await getChannel();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ channelId: SNOWFLAKE });
  });

  it('PUT null clears it; GET → null again', async () => {
    expect((await putChannel({ channelId: SNOWFLAKE })).status).toBe(200);

    const put = await putChannel({ channelId: null });
    expect({ status: put.status, body: put.body as unknown }).toEqual({
      status: 200,
      body: { success: true, channelId: null },
    });

    const res = await getChannel();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ channelId: null });
  });

  it.each([
    ['empty string', { channelId: '' }],
    ['non-digits', { channelId: 'abc' }],
    ['missing channelId', {}],
  ])('PUT %s → 400 and the stored value is unchanged', async (_l, body) => {
    expect((await putChannel({ channelId: SNOWFLAKE })).status).toBe(200);

    const res = await putChannel(body);
    expect(res.status).toBe(400);

    expect((await getChannel()).body).toEqual({ channelId: SNOWFLAKE });
  });

  it('a member → 403 on GET and PUT; the admin positive control → 200', async () => {
    expect((await getChannel(memberToken)).status).toBe(403);
    expect(
      (await putChannel({ channelId: SNOWFLAKE }, memberToken)).status,
    ).toBe(403);
    expect((await getChannel()).status).toBe(200);
    expect((await getChannel()).body).toEqual({ channelId: null });
  });

  it('no JWT → 401', async () => {
    expect((await testApp.request.get(CHANNEL)).status).toBe(401);
  });

  it('twitch plugin inactive → 403 on GET and PUT; active again → 200', async () => {
    await setPluginActive(false);
    try {
      expect((await getChannel()).status).toBe(403);
      expect((await putChannel({ channelId: SNOWFLAKE })).status).toBe(403);
    } finally {
      await setPluginActive(true);
    }
    const res = await getChannel();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ channelId: null });
  });
});
