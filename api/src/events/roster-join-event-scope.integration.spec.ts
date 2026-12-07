/**
 * ROK-2409 — signup ⋈ roster joins stay inside the signup's own event.
 *
 * Seed: event A holds a signup with NO roster row in A, plus a legacy
 * (pre-ROK-2141) roster row that event B holds for that same signup id.
 * Before the fix every join below matched on signup id alone, so the foreign
 * row counted toward A's capacity and hid the signup from A's
 * unassigned-candidate anti-joins.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { eq } from 'drizzle-orm';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import {
  createMemberAndLogin,
  createMmoEvent,
  signupViaDb,
} from './signups.integration.spec-helpers';
import { isEventAtCapacity } from './signups-signup.helpers';
import {
  findConfirmedCandidateForRole,
  reslotTentativeTx,
} from './signups-tentative.helpers';
import { reslotTentativePlayer } from './signup-tentative-reslot.helpers';

let testApp: TestApp;
let adminToken: string;

/** Event A's unslotted signup (prefers dps) and B's legacy row for it. */
async function seedForeignRow(
  status: 'signed_up' | 'tentative',
): Promise<{ eventA: number; eventB: number; signupId: number }> {
  const eventA = await createMmoEvent(testApp, adminToken);
  const eventB = await createMmoEvent(testApp, adminToken);
  const member = await createMemberAndLogin(
    testApp,
    `joinscope-${status}`,
    `joinscope-${status}@test.local`,
  );
  const signup = await signupViaDb(testApp, eventA, member.userId);
  await testApp.db
    .update(schema.eventSignups)
    .set({ status, preferredRoles: ['dps'] })
    .where(eq(schema.eventSignups.id, signup.id));
  await testApp.db
    .insert(schema.rosterAssignments)
    .values({ eventId: eventB, signupId: signup.id, role: 'dps', position: 1 });
  return { eventA, eventB, signupId: signup.id };
}

async function rosterSignupIdsOf(eventId: number): Promise<number[]> {
  const rows = await testApp.db
    .select({ signupId: schema.rosterAssignments.signupId })
    .from(schema.rosterAssignments)
    .where(eq(schema.rosterAssignments.eventId, eventId));
  return rows.map((r) => r.signupId);
}

async function testCapacityIgnoresForeignRow(): Promise<void> {
  const { eventA } = await seedForeignRow('signed_up');
  const full = await isEventAtCapacity(
    testApp.db,
    { slotConfig: null, maxAttendees: 1 },
    eventA,
  );
  expect(full).toBe(false);
}

async function testConfirmedCandidateFound(): Promise<void> {
  const { eventA, signupId } = await seedForeignRow('signed_up');
  const candidate = await findConfirmedCandidateForRole(
    testApp.db,
    eventA,
    'dps',
  );
  expect(candidate).toEqual(expect.objectContaining({ id: signupId }));
}

async function testReslotTxPicksSignup(): Promise<void> {
  const { eventA, eventB, signupId } = await seedForeignRow('tentative');
  const reslotted = await reslotTentativeTx(testApp.db, eventA, 'dps', 2);
  expect(reslotted).toBe(signupId);
  expect(await rosterSignupIdsOf(eventA)).toEqual([signupId]);
  expect(await rosterSignupIdsOf(eventB)).toEqual([signupId]);
}

async function testReslotPlayerPicksSignup(): Promise<void> {
  const { eventA, signupId } = await seedForeignRow('tentative');
  const reslotted = await reslotTentativePlayer(testApp.db, eventA, 'dps', 2);
  expect(reslotted).toBe(signupId);
  expect(await rosterSignupIdsOf(eventA)).toEqual([signupId]);
}

beforeAll(async () => {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

describe("Signup ⋈ roster joins ignore another event's row (ROK-2409)", () => {
  it("isEventAtCapacity does not count event B's slot toward event A", () =>
    testCapacityIgnoresForeignRow());
  it('findConfirmedCandidateForRole still finds the unslotted A signup', () =>
    testConfirmedCandidateFound());
  it('reslotTentativeTx reslots the unslotted A tentative signup', () =>
    testReslotTxPicksSignup());
  it('reslotTentativePlayer reslots the unslotted A tentative signup', () =>
    testReslotPlayerPicksSignup());
});
