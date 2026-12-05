/**
 * ROK-2410 — the upsert reset rule (spec "API changes"): a new handle on a
 * Twitch row clears `twitch_user_id`, `verified_at` and `announce_opt_in`
 * in the same statement; the same handle keeps them. ROK-2411/2412 depend
 * on an old verification never carrying to a new channel.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../../common/testing/test-app';
import { truncateAllTables } from '../../../common/testing/integration-helpers';
import { nonEmpty } from '../../../common/testing/narrow';
import { signTestAccessToken } from '../../../common/testing/sign-test-access-token';
import * as schema from '../../../drizzle/schema';

const ME = '/plugins/twitch/stream-links/me';
const VERIFIED_AT = new Date('2026-12-01T10:00:00.000Z');

let testApp: TestApp;
let user: { id: number; token: string };

async function seedVerifiedTwitchRow(userId: number): Promise<void> {
  await testApp.db.insert(schema.userStreamLinks).values({
    userId,
    platform: 'twitch',
    handle: 'ninja',
    twitchUserId: '19571641',
    verifiedAt: VERIFIED_AT,
    announceOptIn: true,
  });
}

async function storedRow(userId: number) {
  const [row] = nonEmpty(
    await testApp.db
      .select()
      .from(schema.userStreamLinks)
      .where(eq(schema.userStreamLinks.userId, userId)),
    'stream link row',
  );
  return {
    handle: row.handle,
    twitchUserId: row.twitchUserId,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    announceOptIn: row.announceOptIn,
  };
}

beforeAll(async () => {
  testApp = await getTestApp();
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: 'local:upsert', username: 'upsert', role: 'member' })
      .returning({ id: schema.users.id }),
    'user',
  );
  user = {
    id: u.id,
    token: await signTestAccessToken(testApp, {
      sub: u.id,
      username: 'upsert',
    }),
  };
  await seedVerifiedTwitchRow(user.id);
});

describe('PUT stream link — verification reset on a handle change', () => {
  it('a new Twitch handle clears twitch_user_id, verified_at and announce_opt_in', async () => {
    const res = await testApp.request
      .put(`${ME}/twitch`)
      .set({ Authorization: `Bearer ${user.token}` })
      .send({ handle: 'shroud' });
    expect(res.status).toBe(200);
    expect(await storedRow(user.id)).toEqual({
      handle: 'shroud',
      twitchUserId: null,
      verifiedAt: null,
      announceOptIn: false,
    });
  });

  it('the same handle (a pasted URL that normalises to it) keeps the verification', async () => {
    const res = await testApp.request
      .put(`${ME}/twitch`)
      .set({ Authorization: `Bearer ${user.token}` })
      .send({ handle: 'https://www.twitch.tv/Ninja' });
    expect(res.body).toMatchObject({
      handle: 'ninja',
      verified: true,
      verifiedAt: VERIFIED_AT.toISOString(),
      announceOptIn: true,
    });
    expect(await storedRow(user.id)).toEqual({
      handle: 'ninja',
      twitchUserId: '19571641',
      verifiedAt: VERIFIED_AT.toISOString(),
      announceOptIn: true,
    });
  });
});
