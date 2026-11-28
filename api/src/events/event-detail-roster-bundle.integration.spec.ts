/**
 * ROK-2380 (#42): the event detail bundle builds both roster shapes from one
 * signups fetch that selects only the user/character columns the DTOs read.
 * The character DTO must still carry every field, and both slices must match
 * the standalone roster routes.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import {
  createMemberAndLogin,
  createFutureEvent,
} from './signups.integration.spec-helpers';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';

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

async function insertCharacter(userId: number, gameId: number) {
  const [char] = nonEmpty(
    await testApp.db
      .insert(schema.characters)
      .values({
        userId,
        gameId,
        name: 'Projectiontest',
        class: 'Warrior',
        spec: 'Arms',
        role: 'dps',
        roleOverride: 'tank',
        isMain: true,
        itemLevel: 61,
        level: 60,
        avatarUrl: 'https://example.test/a.png',
        race: 'Orc',
        faction: 'horde',
        ruleset: 'classic',
        equipment: { items: [{ slot: 'HEAD', name: 'Big Helm' }] },
        talents: { trees: [] },
      })
      .returning(),
    'character',
  );
  return char;
}

async function signUpWithCharacter(
  token: string,
  eventId: number,
  characterId: string,
) {
  const res = await testApp.request
    .post(`/events/${eventId}/signup`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  expect(res.status).toBe(201);
  const confirm = await testApp.request
    .patch(`/events/${eventId}/signups/${res.body.id}/confirm`)
    .set('Authorization', `Bearer ${token}`)
    .send({ characterId });
  expect(confirm.status).toBe(200);
}

async function setUpEventWithCharacterSignup() {
  const gameId = testApp.seed.game.id;
  const eventId = await createFutureEvent(testApp, adminToken, { gameId });
  const member = await createMemberAndLogin(
    testApp,
    'projmember',
    'projmember@test.local',
  );
  const char = await insertCharacter(member.userId, gameId);
  await signUpWithCharacter(member.token, eventId, char.id);
  return { eventId, member, char };
}

function getAs(path: string) {
  return testApp.request.get(path).set('Authorization', `Bearer ${adminToken}`);
}

async function testCharacterFieldsSurviveProjection() {
  const { eventId, member, char } = await setUpEventWithCharacterSignup();
  const res = await getAs(`/events/${eventId}/detail`);
  expect(res.status).toBe(200);
  const signups = res.body.roster.signups as Array<Record<string, unknown>>;
  const mine = signups.find(
    (s) => (s.user as { id: number }).id === member.userId,
  );
  expect(mine?.user).toMatchObject({
    id: member.userId,
    username: 'projmember',
  });
  expect(mine?.character).toMatchObject({
    id: char.id,
    name: 'Projectiontest',
    class: 'Warrior',
    spec: 'Arms',
    role: 'tank',
    isMain: true,
    itemLevel: 61,
    level: 60,
    avatarUrl: 'https://example.test/a.png',
    race: 'Orc',
    faction: 'horde',
    gameId: testApp.seed.game.id,
    ruleset: 'classic',
  });
  const entries = [
    ...res.body.rosterAssignments.pool,
    ...res.body.rosterAssignments.assignments,
  ] as Array<Record<string, unknown>>;
  const entry = entries.find((e) => e.userId === member.userId);
  expect(entry).toMatchObject({ username: 'projmember' });
  expect(entry?.character).toMatchObject({
    id: char.id,
    className: 'Warrior',
    role: 'tank',
    race: 'Orc',
    ruleset: 'classic',
  });
}

async function testBundleMatchesStandaloneRoutes() {
  const { eventId } = await setUpEventWithCharacterSignup();
  const [detail, roster, assignments] = await Promise.all([
    getAs(`/events/${eventId}/detail`),
    getAs(`/events/${eventId}/roster`),
    getAs(`/events/${eventId}/roster/assignments`),
  ]);
  expect(detail.status).toBe(200);
  expect(detail.body.roster).toEqual(roster.body);
  expect(detail.body.rosterAssignments).toEqual(assignments.body);
  expect(detail.body.roster.count).toBeGreaterThanOrEqual(2);
}

describe('GET /events/:id/detail roster bundle (ROK-2380 #42)', () => {
  it('keeps every character and user field the DTOs read', () =>
    testCharacterFieldsSurviveProjection());
  it('matches the standalone roster and assignment routes', () =>
    testBundleMatchesStandaloneRoutes());
});
