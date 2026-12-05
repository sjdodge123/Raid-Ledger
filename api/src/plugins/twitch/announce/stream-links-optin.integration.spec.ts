/**
 * ROK-2412 — `PUT /plugins/twitch/stream-links/me/twitch/announce`, the
 * player's go-live announcement opt-in, over HTTP against a real DB.
 *
 * TDD: written before the route exists. It reaches the route only through
 * supertest and seeds `user_stream_links` rows directly (verified = both
 * `verifiedAt` and `twitchUserId` set), so it compiles today and fails on its
 * own status / code assertions until L2 lands.
 *
 * Covers AC3 (opt-in refused on an unverified link, row unchanged) and the
 * opt-in half of AC6 (opting out is always allowed), plus 404 / 403 / 401 /
 * 400. Every "refused" case carries a positive control so a missing route
 * (404) cannot satisfy it.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import { and, eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import { writeTwitchAnnounceOptIn } from './stream-announce-optin.helpers';

const OPT_IN = '/plugins/twitch/stream-links/me/twitch/announce';

let testApp: TestApp;
let adminToken: string;
let alice: { id: number; token: string };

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

async function seedLink(
  userId: number,
  o: { verified: boolean; announceOptIn?: boolean },
): Promise<void> {
  await testApp.db.insert(schema.userStreamLinks).values({
    userId,
    platform: 'twitch',
    handle: 'alicestreams',
    twitchUserId: o.verified ? 'tw-alice-1' : null,
    verifiedAt: o.verified ? new Date('2026-12-01T00:00:00Z') : null,
    announceOptIn: o.announceOptIn ?? false,
  });
}

async function linkRow(userId: number) {
  const [row] = nonEmpty(
    await testApp.db
      .select()
      .from(schema.userStreamLinks)
      .where(
        and(
          eq(schema.userStreamLinks.userId, userId),
          eq(schema.userStreamLinks.platform, 'twitch'),
        ),
      ),
    'twitch link row',
  );
  return row;
}

async function putOptIn(token: string | null, body: object) {
  const req = testApp.request.put(OPT_IN);
  const res = await (token ? req.set(auth(token)) : req).send(body);
  return { status: res.status, body: res.body as Record<string, unknown> };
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
  // truncateAllTables wipes `plugins`: install + activate twitch per test.
  const registry = testApp.app.get(PluginRegistryService);
  await registry.ensureInstalled('twitch');
  await registry.activate('twitch');
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  alice = await makeUser('optin-alice');
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('PUT …/me/twitch/announce — eligibility (ROK-2412 AC3)', () => {
  it('no Twitch link → 404 with code TWITCH_LINK_NOT_FOUND', async () => {
    const res = await putOptIn(alice.token, { announceOptIn: true });

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TWITCH_LINK_NOT_FOUND');
  });

  it('unverified link + true → 409 TWITCH_LINK_NOT_VERIFIED and the row is unchanged', async () => {
    await seedLink(alice.id, { verified: false });
    const before = await linkRow(alice.id);

    const res = await putOptIn(alice.token, { announceOptIn: true });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TWITCH_LINK_NOT_VERIFIED');
    const after = await linkRow(alice.id);
    expect(after.announceOptIn).toBe(false);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it('a link with verifiedAt but no twitchUserId counts as unverified → 409', async () => {
    await testApp.db.insert(schema.userStreamLinks).values({
      userId: alice.id,
      platform: 'twitch',
      handle: 'alicestreams',
      twitchUserId: null,
      verifiedAt: new Date('2026-12-01T00:00:00Z'),
    });

    const res = await putOptIn(alice.token, { announceOptIn: true });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TWITCH_LINK_NOT_VERIFIED');
    expect((await linkRow(alice.id)).announceOptIn).toBe(false);
  });

  it('verified link + true → 200, DTO announceOptIn true, row updated', async () => {
    await seedLink(alice.id, { verified: true });

    const res = await putOptIn(alice.token, { announceOptIn: true });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      platform: 'twitch',
      announceOptIn: true,
    });
    expect((await linkRow(alice.id)).announceOptIn).toBe(true);
  });
});

describe('PUT …/me/twitch/announce — opting out (ROK-2412 AC6)', () => {
  it('false on an unverified link → 200 and the row stays false', async () => {
    await seedLink(alice.id, { verified: false, announceOptIn: true });

    const res = await putOptIn(alice.token, { announceOptIn: false });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ announceOptIn: false });
    expect((await linkRow(alice.id)).announceOptIn).toBe(false);
  });

  it('false on a verified, opted-in link → 200 and the row flips to false', async () => {
    await seedLink(alice.id, { verified: true, announceOptIn: true });

    const res = await putOptIn(alice.token, { announceOptIn: false });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ announceOptIn: false });
    expect((await linkRow(alice.id)).announceOptIn).toBe(false);
  });
});

describe('PUT …/me/twitch/announce — guards and validation', () => {
  it('plugin inactive → 403 and the row is unchanged; active again → 200', async () => {
    await seedLink(alice.id, { verified: true });
    await setPluginActive(false);
    try {
      const off = await putOptIn(alice.token, { announceOptIn: true });
      expect(off.status).toBe(403);
      expect((await linkRow(alice.id)).announceOptIn).toBe(false);
    } finally {
      await setPluginActive(true);
    }

    const on = await putOptIn(alice.token, { announceOptIn: true });
    expect(on.status).toBe(200);
  });

  it('no JWT → 401; the same call signed in → 200', async () => {
    await seedLink(alice.id, { verified: true });

    const anon = await putOptIn(null, { announceOptIn: true });
    expect(anon.status).toBe(401);
    expect((await linkRow(alice.id)).announceOptIn).toBe(false);

    const signed = await putOptIn(alice.token, { announceOptIn: true });
    expect(signed.status).toBe(200);
  });

  it.each([
    ['missing field', {}],
    ['string instead of boolean', { announceOptIn: 'yes' }],
    ['null', { announceOptIn: null }],
  ])(
    'invalid body (%s) → 400 and the row is unchanged; a valid body → 200',
    async (_label, body) => {
      await seedLink(alice.id, { verified: true });

      const bad = await putOptIn(alice.token, body);
      expect(bad.status).toBe(400);
      expect((await linkRow(alice.id)).announceOptIn).toBe(false);

      const good = await putOptIn(alice.token, { announceOptIn: true });
      expect(good.status).toBe(200);
    },
  );
});

describe('opt-in write pins the Twitch id it read (ROK-2412 review m6)', () => {
  async function reverifyAs(userId: number, twitchUserId: string) {
    await testApp.db
      .update(schema.userStreamLinks)
      .set({ twitchUserId })
      .where(eq(schema.userStreamLinks.userId, userId));
  }

  it('a re-verify to another channel between read and write leaves the opt-in off', async () => {
    await seedLink(alice.id, { verified: true });
    await reverifyAs(alice.id, 'tw-alice-2');

    const stale = await writeTwitchAnnounceOptIn(
      testApp.db,
      alice.id,
      true,
      'tw-alice-1',
    );

    expect(stale).toBe('TWITCH_LINK_NOT_VERIFIED');
    expect((await linkRow(alice.id)).announceOptIn).toBe(false);
  });

  it('control: the id that is actually stored → opted in', async () => {
    await seedLink(alice.id, { verified: true });
    await reverifyAs(alice.id, 'tw-alice-2');

    const fresh = await writeTwitchAnnounceOptIn(
      testApp.db,
      alice.id,
      true,
      'tw-alice-2',
    );

    expect(fresh).toMatchObject({ announceOptIn: true, platform: 'twitch' });
    expect((await linkRow(alice.id)).announceOptIn).toBe(true);
  });
});
