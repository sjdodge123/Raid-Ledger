/**
 * ROK-2383 #13 — a roster save sets every admin-chosen character in ONE
 * `UPDATE … FROM (VALUES …)` instead of one UPDATE per row. Against a real
 * Postgres this pins what the old loop did:
 * - each signup with a `characterId` gets that character and is confirmed;
 * - a signup whose assignment carries no character keeps its existing
 *   character and confirmation status (it is not nulled);
 * - signups outside the payload are untouched (including the creator's own
 *   signup, which `createFutureEvent` adds).
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { asc, eq } from 'drizzle-orm';
import {
  createMainCharacter,
  createMemberAndLogin,
  createFutureEvent,
  createMmoGame,
  signupViaDb,
} from './signups.integration.spec-helpers';
import {
  replaceRosterAssignments,
  type ResolvedAssignment,
} from './signups-roster-write.helpers';

type SignupRow = typeof schema.eventSignups.$inferSelect;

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

/** A member with a main character on `gameId`, signed up to `eventId`. */
async function memberWithSignup(name: string, eventId: number, gameId: number) {
  const { userId } = await createMemberAndLogin(
    testApp,
    name,
    // local-auth lowercases the login email; the helper stores it as given.
    `${name.toLowerCase()}@test.local`,
  );
  const signup = await signupViaDb(testApp, eventId, userId);
  const character = await createMainCharacter(testApp, userId, gameId, name);
  return { userId, signup, characterId: character.id };
}

function readSignups(eventId: number) {
  return testApp.db
    .select({
      id: schema.eventSignups.id,
      characterId: schema.eventSignups.characterId,
      confirmationStatus: schema.eventSignups.confirmationStatus,
    })
    .from(schema.eventSignups)
    .where(eq(schema.eventSignups.eventId, eventId))
    .orderBy(asc(schema.eventSignups.id));
}

function assign(
  m: { userId: number; signup: SignupRow },
  position: number,
  characterId?: string,
): ResolvedAssignment {
  const base = {
    userId: m.userId,
    signupId: m.signup.id,
    slot: null,
    position,
    isOverride: false,
  };
  return characterId === undefined ? base : { ...base, characterId };
}

describe('replaceRosterAssignments — character overrides (ROK-2383 #13)', () => {
  it('sets several characters at once and leaves a no-character row alone', async () => {
    const game = await createMmoGame(testApp);
    const eventId = await createFutureEvent(testApp, adminToken);
    const a = await memberWithSignup('Ra', eventId, game.id);
    const b = await memberWithSignup('Rb', eventId, game.id);
    const c = await memberWithSignup('Rc', eventId, game.id);
    const d = await memberWithSignup('Rd', eventId, game.id);
    // c already holds a character; its assignment sends none.
    await testApp.db
      .update(schema.eventSignups)
      .set({ characterId: c.characterId })
      .where(eq(schema.eventSignups.id, c.signup.id));
    const members = [a, b, c, d];
    const signupById = new Map(
      members.map((m) => [m.signup.id, m.signup] as const),
    );
    const memberIds = members.map((m) => m.signup.id);
    const others = async () =>
      (await readSignups(eventId)).filter((r) => !memberIds.includes(r.id));
    const othersBefore = await others();

    await testApp.db.transaction((tx) =>
      replaceRosterAssignments(
        tx,
        eventId,
        [
          assign(a, 1, a.characterId),
          assign(b, 2, b.characterId),
          assign(c, 3),
        ],
        signupById,
        { cancelPromotion: () => Promise.resolve() },
      ),
    );

    expect(await others()).toEqual(othersBefore);
    const after = await readSignups(eventId);
    expect(after.filter((r) => memberIds.includes(r.id))).toEqual([
      {
        id: a.signup.id,
        characterId: a.characterId,
        confirmationStatus: 'confirmed',
      },
      {
        id: b.signup.id,
        characterId: b.characterId,
        confirmationStatus: 'confirmed',
      },
      {
        id: c.signup.id,
        characterId: c.characterId,
        confirmationStatus: 'pending',
      },
      { id: d.signup.id, characterId: null, confirmationStatus: 'pending' },
    ]);
  });
});
