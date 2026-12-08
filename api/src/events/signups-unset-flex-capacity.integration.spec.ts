/**
 * ROK-2435 (backlog L4702) — an unset `slot_config.flex` means 0 everywhere
 * (operator ruling 2026-12-08). `computeSlotCapacity` used to count 5 phantom
 * flex slots that the roster query never renders, so an MMO roster with every
 * real slot taken was not "full" and its rows could not match the capacity.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import {
  createMemberAndLogin,
  createMmoEvent,
  signupWithPrefs,
  getSignupAssignment,
} from './signups.integration.spec-helpers';
import { isEventAtCapacity } from './signups-signup.helpers';

/** Three real slots and NO `flex` key. */
const NO_FLEX_CONFIG = { type: 'mmo', tank: 1, healer: 1, dps: 1 };

interface Joined {
  userId: number;
  signupId: number;
}

let testApp: TestApp;
let adminToken: string;

async function setupAll() {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
}

async function resetAfterEach() {
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
}

async function joinAs(
  eventId: number,
  name: string,
  prefs: string[],
): Promise<Joined> {
  const m = await createMemberAndLogin(testApp, name, `${name}@test.local`);
  const signup = await signupWithPrefs(testApp, m.token, eventId, prefs);
  return { userId: m.userId, signupId: signup.id };
}

async function fillRealSlots(
  eventId: number,
): Promise<[Joined, Joined, Joined]> {
  return [
    await joinAs(eventId, 'nf_tank', ['tank']),
    await joinAs(eventId, 'nf_healer', ['healer']),
    await joinAs(eventId, 'nf_dps', ['dps']),
  ];
}

async function capacityReached(eventId: number): Promise<boolean> {
  return isEventAtCapacity(
    testApp.db,
    { slotConfig: NO_FLEX_CONFIG, maxAttendees: null },
    eventId,
  );
}

async function testFullOnceRealSlotsTaken() {
  const eventId = await createMmoEvent(testApp, adminToken, NO_FLEX_CONFIG);
  await joinAs(eventId, 'nf_tank', ['tank']);
  await joinAs(eventId, 'nf_healer', ['healer']);
  expect(await capacityReached(eventId)).toBe(false);
  await joinAs(eventId, 'nf_dps', ['dps']);
  // Before ROK-2435 the capacity was 3 + 5 phantom flex = 8 → false.
  expect(await capacityReached(eventId)).toBe(true);
}

/**
 * Red on revert: under the old rule (3 real + 5 phantom flex = 8) the event
 * is NOT at capacity after the three real signups, so the capacity
 * assertion fails before the overflow ever joins. Only the new rule makes the
 * auto-bench path (not the allocation fallback) the one that benches it.
 */
async function testOverflowBenchedNotPooled() {
  const eventId = await createMmoEvent(testApp, adminToken, NO_FLEX_CONFIG);
  await fillRealSlots(eventId);
  expect(await capacityReached(eventId)).toBe(true);
  const overflow = await joinAs(eventId, 'nf_overflow', ['tank', 'dps']);
  const row = await getSignupAssignment(testApp, overflow.signupId);
  expect(row?.role ?? 'unassigned').toBe('bench');
  const res = await testApp.request.get(
    `/events/${eventId}/roster/assignments`,
  );
  expect(res.status).toBe(200);
  const pool = res.body.pool as Array<{ signupId: number }>;
  expect(pool.map((p) => p.signupId)).not.toContain(overflow.signupId);
}

async function testSavedRosterStaysPlaced() {
  const eventId = await createMmoEvent(testApp, adminToken, NO_FLEX_CONFIG);
  const [tank, healer, dps] = await fillRealSlots(eventId);
  const placements: Array<[Joined, 'tank' | 'healer' | 'dps']> = [
    [tank, 'tank'],
    [healer, 'healer'],
    [dps, 'dps'],
  ];
  const assignments = placements.map(([j, slot]) => ({
    userId: j.userId,
    signupId: j.signupId,
    slot,
    position: 1,
  }));
  const save = await testApp.request
    .patch(`/events/${eventId}/roster`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ assignments });
  expect(save.status).toBe(200);
  const res = await testApp.request.get(
    `/events/${eventId}/roster/assignments`,
  );
  const body = res.body as {
    slots: Record<string, number | undefined>;
    assignments: Array<{ signupId: number; slot: string | null }>;
  };
  expect(body.slots.flex).toBeUndefined();
  const placed = body.assignments.map((a) => `${a.signupId}:${a.slot}`);
  expect(placed.sort()).toEqual(
    [
      `${tank.signupId}:tank`,
      `${healer.signupId}:healer`,
      `${dps.signupId}:dps`,
    ].sort(),
  );
  expect(await capacityReached(eventId)).toBe(true);
}

describe('Unset flex counts as 0 slots (ROK-2435, integration)', () => {
  beforeAll(() => setupAll());
  afterEach(() => resetAfterEach());

  it('an MMO roster without flex is full once its real slots are taken', () =>
    testFullOnceRealSlotsTaken());
  it('the overflow signup is benched, never left in the pool', () =>
    testOverflowBenchedNotPooled());
  it('a saved roster with no flex keeps every row placed and reads full', () =>
    testSavedRosterStaysPlaced());
});
