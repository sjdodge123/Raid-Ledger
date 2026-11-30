/**
 * ROK-2380 (#9, #10): the event list counts signups with the same correlated
 * subquery as the event page, and its signup preview leaves out signups that
 * no longer hold a place (declined / departed / roached out).
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import {
  createMemberAndLogin,
  createFutureEvent,
  createMainCharacter,
  signupViaDb,
} from './signups.integration.spec-helpers';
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

function getAs(path: string) {
  return testApp.request.get(path).set('Authorization', `Bearer ${adminToken}`);
}

async function insertSignup(eventId: number, userId: number, status: string) {
  await testApp.db
    .insert(schema.eventSignups)
    .values({ eventId, userId, status, confirmationStatus: 'pending' });
}

type ListedEvent = {
  id: number;
  signupCount: number;
  signupsPreview?: Array<{ id: number; characters?: unknown[] }>;
};

async function listedEvent(eventId: number): Promise<ListedEvent> {
  const res = await getAs('/events?includeSignups=true');
  expect(res.status).toBe(200);
  const found = (res.body.data as ListedEvent[]).find((e) => e.id === eventId);
  if (!found) throw new Error(`event ${eventId} missing from the list`);
  return found;
}

/** An event with one active member (with a character) + inactive signups. */
async function setUpMixedSignups() {
  const gameId = testApp.seed.game.id;
  const eventId = await createFutureEvent(testApp, adminToken, { gameId });
  const active = await createMemberAndLogin(testApp, 'active', 'a@test.local');
  await createMainCharacter(testApp, active.userId, gameId, 'Warrior');
  await signupViaDb(testApp, eventId, active.userId);
  const inactiveIds: number[] = [];
  for (const status of ['declined', 'departed', 'roached_out']) {
    const u = await createMemberAndLogin(testApp, status, `${status}@t.local`);
    await insertSignup(eventId, u.userId, status);
    inactiveIds.push(u.userId);
  }
  return { eventId, activeId: active.userId, inactiveIds };
}

async function testCountMatchesEventPage() {
  const { eventId } = await setUpMixedSignups();
  const listed = await listedEvent(eventId);
  const detail = await getAs(`/events/${eventId}`);
  expect(detail.status).toBe(200);
  expect(Number(listed.signupCount)).toBe(Number(detail.body.signupCount));
  const preview = listed.signupsPreview ?? [];
  expect(Number(listed.signupCount)).toBe(preview.length);
}

async function testPreviewLeavesOutInactive() {
  const { eventId, activeId, inactiveIds } = await setUpMixedSignups();
  const preview = (await listedEvent(eventId)).signupsPreview ?? [];
  const ids = preview.map((p) => p.id);
  expect(ids).toContain(activeId);
  for (const id of inactiveIds) expect(ids).not.toContain(id);
  const active = preview.find((p) => p.id === activeId);
  expect(active?.characters).toEqual([
    expect.objectContaining({ gameId: testApp.seed.game.id }),
  ]);
}

/** ROK-2380 (#11): narrowed creator/game columns still fill the DTO. */
async function testCreatorAndGameFieldsUnchanged() {
  const { eventId } = await setUpMixedSignups();
  const { adminUser, game } = testApp.seed;
  const expected = {
    creator: {
      id: adminUser.id,
      username: adminUser.username,
      avatar: adminUser.avatar,
      discordId: adminUser.discordId,
      customAvatarUrl: adminUser.customAvatarUrl,
    },
    game: {
      id: game.id,
      name: game.name,
      slug: game.slug,
      coverUrl: game.coverUrl,
      hasRoles: game.hasRoles,
    },
  };
  const listed = await getAs('/events?includeSignups=true');
  const row = (listed.body.data as Array<Record<string, unknown>>).find(
    (e) => e.id === eventId,
  );
  expect(row).toMatchObject(expected);
  const detail = await getAs(`/events/${eventId}`);
  expect(detail.body).toMatchObject(expected);
}

describe('GET /events list signups (ROK-2380 #9, #10, #11)', () => {
  it('keeps every creator and game field the DTO maps', () =>
    testCreatorAndGameFieldsUnchanged());
  it('counts active signups exactly like GET /events/:id', () =>
    testCountMatchesEventPage());
  it('leaves inactive signups out of the preview, characters kept', () =>
    testPreviewLeavesOutInactive());
});
