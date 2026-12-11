/**
 * Backlog 4979 — the Discord bot's signup ⋈ roster joins stay inside the
 * signup's own event, as ROK-2409/ROK-2433 made the non-bot joins do.
 *
 * Seed: event A holds one signup (events inserted directly, no auto-signup),
 * slotted as tank in A, plus a legacy (pre-ROK-2141) roster row that event B
 * holds for that same signup id as dps.
 * Before the fix the embed and voice joins matched on signup id alone, so A's
 * embed listed the signup twice (once with B's role) and B's role counts
 * counted A's signup.
 */
import { eq, inArray } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import {
  createMemberAndLogin,
  createPastEvent,
  MMO_SLOT_CONFIG,
  signupViaDb,
} from '../events/signups.integration.spec-helpers';
import { buildEventData } from './processors/embed-sync.helpers';
import {
  queryRoleCounts,
  querySignupRows,
} from './services/embed-poster.helpers';
import { fetchRosterSignupRows } from './services/ephemeral-voice.db-helpers';
import { ChannelResolverService } from './services/channel-resolver.service';

let testApp: TestApp;

/** A future MMO event inserted straight into the DB: no creator auto-signup. */
async function insertMmoEvent(title: string): Promise<number> {
  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
  return createPastEvent(testApp, testApp.seed.adminUser.id, {
    title,
    duration: [start, end] as [Date, Date],
    slotConfig: MMO_SLOT_CONFIG,
  });
}

/**
 * A's signup slotted tank in A, plus B's legacy dps row for it. Events are
 * inserted directly so no creator auto-signup joins A or B, and the seed
 * asserts the cross-event row exists, so the joins under test are the only
 * thing that can hide it.
 */
async function seedForeignRow(): Promise<{ eventA: number; eventB: number }> {
  const eventA = await insertMmoEvent('Bot join scope A');
  const eventB = await insertMmoEvent('Bot join scope B');
  const member = await createMemberAndLogin(
    testApp,
    'botjoinscope',
    'botjoinscope@test.local',
  );
  const signup = await signupViaDb(testApp, eventA, member.userId);
  await testApp.db.insert(schema.rosterAssignments).values({
    eventId: eventA,
    signupId: signup.id,
    role: 'tank',
    position: 1,
  });
  await testApp.db
    .insert(schema.rosterAssignments)
    .values({ eventId: eventB, signupId: signup.id, role: 'dps', position: 1 });
  const rows = await testApp.db
    .select({
      eventId: schema.rosterAssignments.eventId,
      role: schema.rosterAssignments.role,
    })
    .from(schema.rosterAssignments)
    .where(eq(schema.rosterAssignments.signupId, signup.id));
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual({ eventId: eventB, role: 'dps' });
  const signups = await testApp.db
    .select({ id: schema.eventSignups.id })
    .from(schema.eventSignups)
    .where(inArray(schema.eventSignups.eventId, [eventA, eventB]));
  expect(signups).toEqual([{ id: signup.id }]);
  return { eventA, eventB };
}

async function eventRow(
  eventId: number,
): Promise<typeof schema.events.$inferSelect> {
  const [row] = await testApp.db
    .select()
    .from(schema.events)
    .where(eq(schema.events.id, eventId));
  if (!row) throw new Error(`event ${eventId} not found`);
  return row;
}

async function testPosterSignupRows(): Promise<void> {
  const { eventA } = await seedForeignRow();
  const rows = await querySignupRows(testApp.db, eventA);
  expect(rows.map((r) => r.role)).toEqual(['tank']);
}

async function testPosterRoleCounts(): Promise<void> {
  const { eventA, eventB } = await seedForeignRow();
  expect(await queryRoleCounts(testApp.db, eventA)).toEqual({ tank: 1 });
  expect(await queryRoleCounts(testApp.db, eventB)).toEqual({});
}

async function testSyncEmbedData(): Promise<void> {
  const { eventA, eventB } = await seedForeignRow();
  const resolver = testApp.app.get(ChannelResolverService);
  jest.spyOn(resolver, 'resolveChannelForEvent').mockResolvedValue(null);
  const dataA = await buildEventData(
    testApp.db,
    await eventRow(eventA),
    resolver,
  );
  expect(dataA.signupMentions?.map((m) => m.role)).toEqual(['tank']);
  const dataB = await buildEventData(
    testApp.db,
    await eventRow(eventB),
    resolver,
  );
  expect(dataB.roleCounts).toEqual({});
}

async function testVoiceRosterRows(): Promise<void> {
  const { eventA } = await seedForeignRow();
  const rows = await fetchRosterSignupRows(testApp.db, eventA);
  expect(rows.map((r) => r.assignedSlot)).toEqual(['tank']);
}

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  jest.restoreAllMocks();
  testApp.seed = await truncateAllTables(testApp.db);
});

describe("Bot signup ⋈ roster joins ignore another event's row (backlog 4979)", () => {
  it('embed-poster querySignupRows lists the signup once, with its own role', () =>
    testPosterSignupRows());
  it("embed-poster queryRoleCounts does not count A's signup toward B", () =>
    testPosterRoleCounts());
  it('embed-sync buildEventData shows one line in A and no role count in B', () =>
    testSyncEmbedData());
  it('ephemeral-voice fetchRosterSignupRows returns one row with its own slot', () =>
    testVoiceRosterRows());
});
