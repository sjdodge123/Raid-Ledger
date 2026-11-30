/**
 * ROK-2377 #35 — taste profiles honour the `show_activity` opt-out on real SQL.
 *
 * - GET /users/:id/taste-profile of an opted-out target returns zeroed
 *   intensity metrics and no co-play partners to other members; the owner
 *   and admins still get the full profile.
 * - An opted-out member drops out of other people's similar-players lists.
 */
import { sql } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../common/testing/integration-helpers';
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

const METRICS = { intensity: 70, focus: 60, breadth: 40, consistency: 55 };
const ZERO_METRICS = { intensity: 0, focus: 0, breadth: 0, consistency: 0 };

async function seedVector(userId: number, vector: number[]): Promise<void> {
  await testApp.db.execute(sql`
    INSERT INTO player_taste_vectors
      (user_id, vector, dimensions, intensity_metrics, signal_hash)
    VALUES (
      ${userId}, ${`[${vector.join(',')}]`}::vector, '{}'::jsonb,
      ${JSON.stringify(METRICS)}::jsonb, ${`h-${userId}`}
    )
  `);
}

async function seedCoPlay(a: number, b: number): Promise<void> {
  await testApp.db.execute(sql`
    INSERT INTO player_co_play
      (user_id_a, user_id_b, session_count, total_minutes, last_played_at, games_played)
    VALUES (${Math.min(a, b)}, ${Math.max(a, b)}, 3, 120, NOW(), '[]'::jsonb)
  `);
}

async function setShowActivity(userId: number, enabled: boolean) {
  await testApp.db
    .insert(schema.userPreferences)
    .values({ userId, key: 'show_activity', value: enabled })
    .onConflictDoUpdate({
      target: [schema.userPreferences.userId, schema.userPreferences.key],
      set: { value: enabled },
    });
}

interface World {
  target: number;
  targetToken: string;
  sharingPeer: number;
  viewerToken: string;
}

/** Opted-out target + a sharing peer, near-identical vectors, co-play pair. */
async function seedWorld(): Promise<World> {
  const mk = (name: string) =>
    createMemberAndLogin(testApp, name, `${name}@test.local`);
  const target = await mk('sa-target');
  const sharingPeer = (await mk('sa-peer')).userId;
  const viewerToken = (await mk('sa-viewer')).token;
  await seedVector(target.userId, [1, 0.1, 0, 0, 0, 0, 0]);
  await seedVector(sharingPeer, [1, 0.1, 0, 0, 0, 0, 0]);
  await seedCoPlay(target.userId, sharingPeer);
  await setShowActivity(target.userId, false);
  await setShowActivity(sharingPeer, true);
  return {
    target: target.userId,
    targetToken: target.token,
    sharingPeer,
    viewerToken,
  };
}

function get(path: string, token: string) {
  return testApp.request.get(path).set('Authorization', `Bearer ${token}`);
}

/** userIds from a response list; a malformed row fails loudly as NaN. */
function ids(rows: unknown): number[] {
  if (!Array.isArray(rows)) throw new Error('expected an array of rows');
  return rows.map((r: unknown) =>
    typeof r === 'object' && r !== null && 'userId' in r
      ? Number(r.userId)
      : Number.NaN,
  );
}

describe('ROK-2377 #35 — taste-profile redaction for show_activity=false', () => {
  it('a member sees zeroed intensity metrics and no co-play partners', async () => {
    const w = await seedWorld();
    const res = await get(`/users/${w.target}/taste-profile`, w.viewerToken);
    expect(res.status).toBe(200);
    expect(res.body.intensityMetrics).toEqual(ZERO_METRICS);
    expect(res.body.coPlayPartners).toEqual([]);
  });

  it('the opted-out user still sees their own full profile', async () => {
    const w = await seedWorld();
    const res = await get(`/users/${w.target}/taste-profile`, w.targetToken);
    expect(res.status).toBe(200);
    expect(res.body.intensityMetrics).toEqual(METRICS);
    expect(ids(res.body.coPlayPartners)).toEqual([w.sharingPeer]);
  });

  it('an admin still sees the full profile', async () => {
    const w = await seedWorld();
    const res = await get(`/users/${w.target}/taste-profile`, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.intensityMetrics).toEqual(METRICS);
    expect(ids(res.body.coPlayPartners)).toEqual([w.sharingPeer]);
  });

  it('a target with show_activity=true is not redacted', async () => {
    const w = await seedWorld();
    const res = await get(
      `/users/${w.sharingPeer}/taste-profile`,
      w.viewerToken,
    );
    expect(res.status).toBe(200);
    expect(res.body.intensityMetrics).toEqual(METRICS);
    expect(ids(res.body.coPlayPartners)).toEqual([w.target]);
  });
});

describe('ROK-2377 #35 — similar-players excludes show_activity=false', () => {
  it('an opted-out member drops out of another member’s list, for member and admin', async () => {
    const w = await seedWorld();
    const anchor = (
      await createMemberAndLogin(testApp, 'sa-anchor', 'sa-anchor@test.local')
    ).userId;
    await seedVector(anchor, [1, 0, 0, 0, 0, 0, 0]);
    for (const token of [w.viewerToken, adminToken]) {
      const res = await get(`/users/${anchor}/similar-players`, token);
      expect(res.status).toBe(200);
      const similar = ids(res.body.similar);
      expect(similar).toContain(w.sharingPeer);
      expect(similar).not.toContain(w.target);
    }
  });
});
