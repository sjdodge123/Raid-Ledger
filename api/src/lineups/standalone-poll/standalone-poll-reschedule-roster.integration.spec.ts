/**
 * ROK-2463 — a reschedule poll enrols the linked event's roster.
 *
 * Reschedule → "Poll for the best time" posts `{ gameId, linkedEventId }` and
 * nothing else, so the poll used to open with the creator as its only member
 * and the people already signed up had to be added by hand. The server now
 * adds the event's active roster (signed_up / tentative RL members) as match
 * members at creation.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../../common/testing/integration-helpers';
import * as schema from '../../drizzle/schema';
import { nonEmpty } from '../../common/testing/narrow';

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

async function createUser(tag: string, deactivated = false): Promise<number> {
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({
        discordId: `local:${tag}@test.local`,
        username: tag,
        role: 'member',
        ...(deactivated ? { deactivatedAt: new Date() } : {}),
      })
      .returning(),
    'user',
  );
  return user.id;
}

async function createEvent(title: string): Promise<number> {
  const start = new Date(Date.now() + 86_400_000);
  const end = new Date(Date.now() + 90_000_000);
  const [event] = nonEmpty(
    await testApp.db
      .insert(schema.events)
      .values({
        title,
        gameId: testApp.seed.game.id,
        duration: [start, end],
        maxAttendees: 10,
        creatorId: testApp.seed.adminUser.id,
      })
      .returning(),
    'event',
  );
  return event.id;
}

async function addSignup(eventId: number, userId: number, status: string) {
  await testApp.db
    .insert(schema.eventSignups)
    .values({ eventId, userId, status });
}

function postSchedulingPoll(body: Record<string, unknown>) {
  return testApp.request
    .post('/scheduling-polls')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(body);
}

/** The poll's member user ids, ascending. */
async function memberIds(matchId: number): Promise<number[]> {
  const rows = await testApp.db
    .select({ userId: schema.communityLineupMatchMembers.userId })
    .from(schema.communityLineupMatchMembers)
    .where(eq(schema.communityLineupMatchMembers.matchId, matchId));
  return rows.map((r) => r.userId).sort((a, b) => a - b);
}

const ascending = (ids: number[]) => [...ids].sort((a, b) => a - b);

describe('POST /scheduling-polls — reschedule poll roster (ROK-2463)', () => {
  it('adds the linked event signed-up and tentative members to the poll', async () => {
    const eventId = await createEvent('Roster Enrol');
    const signedUp = await createUser('roster-signed-up');
    const tentative = await createUser('roster-tentative');
    const declined = await createUser('roster-declined');
    const deactivated = await createUser('roster-deactivated', true);
    await addSignup(eventId, signedUp, 'signed_up');
    await addSignup(eventId, tentative, 'tentative');
    await addSignup(eventId, declined, 'declined');
    await addSignup(eventId, deactivated, 'signed_up');
    // An anonymous Discord signup has no RL account to enrol.
    await testApp.db.insert(schema.eventSignups).values({
      eventId,
      discordUserId: 'anon-roster-user',
      status: 'signed_up',
    });

    const res = await postSchedulingPoll({
      gameId: testApp.seed.game.id,
      linkedEventId: eventId,
    });

    expect(res.status).toBe(201);
    const creator = testApp.seed.adminUser.id;
    expect(await memberIds(res.body.id as number)).toEqual(
      ascending([creator, signedUp, tentative]),
    );
    expect(res.body.memberCount).toBe(3);
  });

  it('enrols a creator who is on the roster only once, next to picked members', async () => {
    const eventId = await createEvent('Roster Overlap');
    const creator = testApp.seed.adminUser.id;
    const pickedAndOnRoster = await createUser('overlap-both');
    const rosterOnly = await createUser('overlap-roster-only');
    const picked = await createUser('overlap-picked');
    await addSignup(eventId, creator, 'signed_up');
    await addSignup(eventId, pickedAndOnRoster, 'signed_up');
    await addSignup(eventId, rosterOnly, 'tentative');

    const res = await postSchedulingPoll({
      gameId: testApp.seed.game.id,
      linkedEventId: eventId,
      // `pickedAndOnRoster` is picked AND signed up — still one row.
      memberUserIds: [picked, pickedAndOnRoster],
    });

    expect(res.status).toBe(201);
    expect(await memberIds(res.body.id as number)).toEqual(
      ascending([creator, pickedAndOnRoster, rosterOnly, picked]),
    );
  });

  it('keeps a poll with no linked event to its creator', async () => {
    const eventId = await createEvent('Unlinked Event');
    await addSignup(eventId, await createUser('unlinked-signup'), 'signed_up');

    const res = await postSchedulingPoll({ gameId: testApp.seed.game.id });

    expect(res.status).toBe(201);
    expect(await memberIds(res.body.id as number)).toEqual([
      testApp.seed.adminUser.id,
    ]);
  });
});
