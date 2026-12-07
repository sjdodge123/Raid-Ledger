/**
 * ROK-2411 — the verified Twitch row outside the OAuth round trip:
 * - Unlink: `DELETE /plugins/twitch/stream-links/me/twitch/verification`
 *   (spec I12, I13, impersonation 403),
 * - the lock on `PUT …/me/twitch` once verified (409 on another handle),
 * - `DELETE …/me/twitch` still removes a verified row,
 * - the DEMO fixture `POST /admin/test/twitch/verified-link`.
 *
 * TDD: written before the implementation; HTTP only, so it compiles today
 * and fails on status/body assertions.
 *
 * Lifecycle per TESTING.md: `getTestApp()` once, `truncateAllTables()` in
 * `beforeEach`, no `afterAll` truncate.
 */
import { TWITCH_LINK_LOCKED_MESSAGE } from '@raid-ledger/contract';
import { eq } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../../../common/testing/integration-helpers';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import { IMPERSONATION_SIGNIN_METHODS_MESSAGE } from '../../../auth/impersonation-guard.helpers';
import { SettingsService } from '../../../settings/settings.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';
import {
  auth,
  makeMember,
  must,
  seedTwitchRow,
  setCredentials,
  setPluginActive,
  twitchRowOf,
  type Member,
} from '../link/twitch-link.integration.spec-helpers';

const ME = '/plugins/twitch/stream-links/me';
const UNVERIFY = `${ME}/twitch/verification`;
const FIXTURE = '/admin/test/twitch/verified-link';
const VERIFIED_AT = new Date('2026-12-01T10:00:00.000Z');
const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

let testApp: TestApp;
let adminToken: string;
let me: Member;

async function setDemoMode(on: boolean): Promise<void> {
  process.env.DEMO_MODE = on ? 'true' : 'false';
  await testApp.app.get(SettingsService).setDemoMode(on);
}

async function seedVerified(userId: number, handle = 'ninja', id = '19571641') {
  await seedTwitchRow(testApp, userId, {
    handle,
    twitchUserId: id,
    verifiedAt: VERIFIED_AT,
    announceOptIn: true,
  });
}

/** The stored row as plain values, null when there is none. */
async function rowOf(userId: number) {
  const row = await twitchRowOf(testApp, userId);
  if (!row) return null;
  return {
    handle: row.handle,
    twitchUserId: row.twitchUserId,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    announceOptIn: row.announceOptIn,
  };
}

const VERIFIED_ROW = {
  handle: 'ninja',
  twitchUserId: '19571641',
  verifiedAt: VERIFIED_AT.toISOString(),
  announceOptIn: true,
};

const UNVERIFIED_ROW = {
  handle: 'ninja',
  twitchUserId: null,
  verifiedAt: null,
  announceOptIn: false,
};

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  await setPluginActive(testApp, true);
  setCredentials(testApp, true);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  me = await makeMember(testApp, 'twverify-me');
});

afterEach(async () => {
  jest.restoreAllMocks();
  await testApp.app.get(SettingsService).setDemoMode(false);
  if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
});

const unverify = (token: string) =>
  testApp.request.delete(UNVERIFY).set(auth(token));

describe('Unlink — DELETE …/me/twitch/verification (AC5)', () => {
  it('I12: 204, keeps the handle, clears the id + verified_at and the opt-in; a second call is 204', async () => {
    await seedVerified(me.id);
    expect((await unverify(me.token)).status).toBe(204);
    expect(await rowOf(me.id)).toEqual(UNVERIFIED_ROW);
    expect((await unverify(me.token)).status).toBe(204);
    expect(await rowOf(me.id)).toEqual(UNVERIFIED_ROW);
  });

  it('with no Twitch row: 204 and no row is created', async () => {
    expect((await unverify(me.token)).status).toBe(204);
    expect(await rowOf(me.id)).toBeNull();
  });

  it('leaves another user’s verified row alone', async () => {
    const other = await makeMember(testApp, 'twverify-other');
    await seedVerified(other.id, 'otherchan', '555');
    await seedVerified(me.id);
    expect((await unverify(me.token)).status).toBe(204);
    expect(await rowOf(other.id)).toEqual({
      handle: 'otherchan',
      twitchUserId: '555',
      verifiedAt: VERIFIED_AT.toISOString(),
      announceOptIn: true,
    });
  });

  it('I13: still 204 and cleared with the plugin deactivated and no credentials (D6)', async () => {
    await seedVerified(me.id);
    await setPluginActive(testApp, false);
    setCredentials(testApp, false);
    try {
      expect((await unverify(me.token)).status).toBe(204);
      expect(await rowOf(me.id)).toEqual(UNVERIFIED_ROW);
    } finally {
      await setPluginActive(testApp, true);
    }
  });

  it('signed out → 401', async () => {
    expect((await testApp.request.delete(UNVERIFY)).status).toBe(401);
  });

  it('an impersonation session → 403 with the sign-in methods message, row untouched', async () => {
    await seedVerified(me.id);
    const token = await signTestAccessToken(testApp, {
      sub: me.id,
      username: 'twverify-me',
      impersonatedBy: testApp.seed.adminUser.id,
    });
    const res = await unverify(token);
    expect({
      status: res.status,
      message: (res.body as { message?: unknown }).message,
    }).toEqual({ status: 403, message: IMPERSONATION_SIGNIN_METHODS_MESSAGE });
    expect(await rowOf(me.id)).toEqual(VERIFIED_ROW);
  });
});

describe('Lock — a verified Twitch link changes only through Unlink', () => {
  const put = (handle: string) =>
    testApp.request.put(`${ME}/twitch`).set(auth(me.token)).send({ handle });

  it('PUT a different handle on a verified row → 409 LOCKED, row untouched', async () => {
    await seedVerified(me.id);
    const res = await put('shroud');
    expect({
      status: res.status,
      message: (res.body as { message?: unknown }).message,
    }).toEqual({ status: 409, message: TWITCH_LINK_LOCKED_MESSAGE });
    expect(await rowOf(me.id)).toEqual(VERIFIED_ROW);
  });

  it('PUT the same handle (pasted URL) → 200, verification and opt-in kept', async () => {
    await seedVerified(me.id);
    const res = await put('https://www.twitch.tv/Ninja');
    expect(res.status).toBe(200);
    expect(await rowOf(me.id)).toEqual(VERIFIED_ROW);
  });

  it('after Unlink, a new handle is accepted again', async () => {
    await seedVerified(me.id);
    expect((await unverify(me.token)).status).toBe(204);
    expect((await put('shroud')).status).toBe(200);
    expect(await rowOf(me.id)).toMatchObject({ handle: 'shroud' });
  });

  it('DELETE …/me/twitch on a verified row → 204 and the whole row is gone', async () => {
    await seedVerified(me.id);
    const res = await testApp.request
      .delete(`${ME}/twitch`)
      .set(auth(me.token));
    expect(res.status).toBe(204);
    expect(await rowOf(me.id)).toBeNull();
  });
});

describe('DELETE …/me/twitch while impersonating (ROK-2411 security fix)', () => {
  const impersonate = () =>
    signTestAccessToken(testApp, {
      sub: me.id,
      username: 'twverify-me',
      impersonatedBy: testApp.seed.adminUser.id,
    });
  const del = (token: string) =>
    testApp.request.delete(`${ME}/twitch`).set(auth(token));

  it('a verified row → 403 with the sign-in methods message, row (id, verified_at, opt-in) intact', async () => {
    await seedVerified(me.id);
    const res = await del(await impersonate());
    expect({
      status: res.status,
      message: (res.body as { message?: unknown }).message,
    }).toEqual({ status: 403, message: IMPERSONATION_SIGNIN_METHODS_MESSAGE });
    expect(await rowOf(me.id)).toEqual(VERIFIED_ROW);
  });

  it('an unverified Twitch row → 204 and the row is gone', async () => {
    await seedTwitchRow(testApp, me.id, { handle: 'typedchan' });
    expect((await del(await impersonate())).status).toBe(204);
    expect(await rowOf(me.id)).toBeNull();
  });

  it('no Twitch row → 204', async () => {
    expect((await del(await impersonate())).status).toBe(204);
  });

  it('YouTube and Kick rows → 204 each and both rows are gone (the refusal is Twitch-verified only)', async () => {
    await seedVerified(me.id);
    await testApp.db.insert(schema.userStreamLinks).values([
      { userId: me.id, platform: 'youtube', handle: 'yt-chan' },
      { userId: me.id, platform: 'kick', handle: 'kickchan' },
    ]);
    const token = await impersonate();
    const yt = await testApp.request.delete(`${ME}/youtube`).set(auth(token));
    const kick = await testApp.request.delete(`${ME}/kick`).set(auth(token));
    expect([yt.status, kick.status]).toEqual([204, 204]);
    const left = await testApp.db
      .select({ platform: schema.userStreamLinks.platform })
      .from(schema.userStreamLinks)
      .where(eq(schema.userStreamLinks.userId, me.id));
    expect(left.map((r) => r.platform)).toEqual(['twitch']);
    expect(await rowOf(me.id)).toEqual(VERIFIED_ROW);
  });
});

describe('DEMO fixture — POST /admin/test/twitch/verified-link', () => {
  const post = (body: object, token = adminToken) =>
    testApp.request.post(FIXTURE).set(auth(token)).send(body);

  beforeEach(async () => {
    await setDemoMode(true);
  });

  it('200 with the stored shape; the row is verified with the opt-in given', async () => {
    const res = await post({
      userId: me.id,
      twitchUserId: '880001',
      login: 'fixturechan',
      announceOptIn: true,
    });
    expect(res.status).toBe(200);
    const body = res.body as Record<string, unknown>;
    expect(body).toEqual({
      userId: me.id,
      twitchUserId: '880001',
      login: 'fixturechan',
      announceOptIn: true,
      verifiedAt: expect.any(String),
    });
    const row = must(await twitchRowOf(testApp, me.id), 'fixture row');
    expect({
      handle: row.handle,
      twitchUserId: row.twitchUserId,
      announceOptIn: row.announceOptIn,
      verifiedAt: row.verifiedAt?.toISOString(),
    }).toEqual({
      handle: 'fixturechan',
      twitchUserId: '880001',
      announceOptIn: true,
      verifiedAt: new Date(String(body.verifiedAt)).toISOString(),
    });
  });

  it('upserts an existing typed row, lower-cases the login, defaults the opt-in to false', async () => {
    await seedTwitchRow(testApp, me.id, { handle: 'typedchan' });
    const res = await post({
      userId: me.id,
      twitchUserId: '880002',
      login: 'Mixed_Case',
    });
    expect(res.status).toBe(200);
    expect(await rowOf(me.id)).toMatchObject({
      handle: 'mixed_case',
      twitchUserId: '880002',
      verifiedAt: expect.any(String),
      announceOptIn: false,
    });
  });

  it('installs and activates the twitch plugin', async () => {
    await setPluginActive(testApp, false);
    const res = await post({
      userId: me.id,
      twitchUserId: '880003',
      login: 'activator',
    });
    expect(res.status).toBe(200);
    expect(testApp.app.get(PluginRegistryService).isActive('twitch')).toBe(
      true,
    );
  });

  it.each([
    ['a missing twitchUserId', { login: 'abc' }],
    ['a non-numeric twitchUserId', { twitchUserId: 'abc', login: 'abc' }],
    ['a 21-digit twitchUserId', { twitchUserId: '1'.repeat(21), login: 'abc' }],
    ['a login outside the charset', { twitchUserId: '1', login: 'bad login!' }],
    ['a 26-char login', { twitchUserId: '1', login: 'a'.repeat(26) }],
    ['an unknown key', { twitchUserId: '1', login: 'abc', extra: true }],
    [
      'a non-boolean announceOptIn',
      { twitchUserId: '1', login: 'abc', announceOptIn: 'yes' },
    ],
  ])('400 on %s, nothing written', async (_label, partial) => {
    const res = await post({ userId: me.id, ...partial });
    expect(res.status).toBe(400);
    expect(await rowOf(me.id)).toBeNull();
  });

  it('400 when userId is not a number', async () => {
    const res = await post({
      userId: String(me.id),
      twitchUserId: '1',
      login: 'abc',
    });
    expect(res.status).toBe(400);
  });

  it('404 for an unknown user', async () => {
    const res = await post({
      userId: 99999999,
      twitchUserId: '880004',
      login: 'ghost',
    });
    expect(res.status).toBe(404);
  });

  it('409 when another user holds that twitchUserId; nothing written for the caller', async () => {
    const other = await makeMember(testApp, 'twverify-holder');
    await seedVerified(other.id, 'holder', '880005');
    const res = await post({
      userId: me.id,
      twitchUserId: '880005',
      login: 'holder',
    });
    expect(res.status).toBe(409);
    expect(await rowOf(me.id)).toBeNull();
    expect(await rowOf(other.id)).toMatchObject({ twitchUserId: '880005' });
  });

  it('a non-admin is refused (403) and nothing is written', async () => {
    const res = await post(
      { userId: me.id, twitchUserId: '880006', login: 'sneaky' },
      me.token,
    );
    expect(res.status).toBe(403);
    expect(await rowOf(me.id)).toBeNull();
  });
});
