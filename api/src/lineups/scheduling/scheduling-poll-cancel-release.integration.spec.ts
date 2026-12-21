/**
 * Cancelling a reschedule poll, or the event it is linked to, leaves no stuck
 * state.
 *
 * A reschedule poll stamps `events.rescheduling_poll_id`; while that is set
 * the event is hidden from every list and refuses sign-ups. Two cancel paths
 * used to leave things half-closed (seen in production on 2026-12-17):
 *
 * 1. Cancelling the EVENT left its open poll `scheduling` — still listed under
 *    Open polls, still votable, on a dead event.
 * 2. Cancelling the POLL archived only the match. The event stayed hidden
 *    until the poll's carrier lineup archived at its deadline (two weeks).
 *
 * Also pinned here: a link is cleared only by the poll it names, so an older
 * poll's archive or lock-in cannot wipe a newer poll's link.
 *
 * Regression proof: with the fix reverted, "closes the open reschedule poll"
 * fails on `status` (`scheduling`, expected `archived`) and "releases the
 * event at once" fails on `rescheduling_poll_id` (the match id, expected
 * null).
 */
import { and, eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../../common/testing/integration-helpers';
import { nonEmpty } from '../../common/testing/narrow';
import { APP_EVENT_EVENTS } from '../../discord-bot/discord-bot.constants';
import { EmbedSyncQueueService } from '../../discord-bot/queues/embed-sync.queue';
import * as schema from '../../drizzle/schema';
import { EventsService } from '../../events/events.service';
import { generatePublicSlug } from '../public-lineup-slug.helpers';
import {
  clearLinkedEventsByLineup,
  completeStandalonePoll,
  insertDecidedLineup,
  insertSchedulingMatch,
} from '../standalone-poll/standalone-poll-query.helpers';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';

const EVENT_CANCELLED_REASON = 'The event was cancelled';
const HEAL_REASON = 'reschedule-poll-cleared';

let testApp: TestApp;
let adminToken: string;
/** Stubbed: a real BullMQ poll-card job would outlive the test's truncate. */
let fire: jest.SpyInstance<void, [matchId: number]>;
/** Stubbed for the same reason; its calls are the event-card heal. */
let enqueue: jest.SpyInstance<Promise<void>, [eventId: number, reason: string]>;
/** Called through: its calls are the `UPDATED` re-emit on release. */
let lifecycle: jest.SpyInstance<Promise<void>, [eventId: number, key: string]>;

beforeAll(async () => {
  testApp = await getTestApp();
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

beforeEach(() => {
  fire = jest
    .spyOn(testApp.app.get(SchedulingPollEmbedService), 'fireUpdateEmbed')
    .mockImplementation(() => undefined);
  enqueue = jest
    .spyOn(testApp.app.get(EmbedSyncQueueService, { strict: false }), 'enqueue')
    .mockResolvedValue(undefined);
  lifecycle = jest.spyOn(
    testApp.app.get(EventsService, { strict: false }),
    'emitLifecycleEvent',
  );
});

afterEach(async () => {
  jest.restoreAllMocks();
  testApp.seed = await truncateAllTables(testApp.db);
  adminToken = await loginAsAdmin(testApp.request, testApp.seed);
});

/**
 * Give an async listener up to 5 s to make `check` true, then return either
 * way — the caller's `expect` reports what did not happen.
 */
async function settle(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

const auth = () => ({ Authorization: `Bearer ${adminToken}` });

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

/** A member signed up to the event — the poll enrols them as a voter. */
async function addSignedUpMember(eventId: number, tag: string) {
  const [user] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({
        discordId: `local:${tag}@test.local`,
        username: tag,
        role: 'member',
      })
      .returning(),
    'user',
  );
  await testApp.db
    .insert(schema.eventSignups)
    .values({ eventId, userId: user.id, status: 'signed_up' });
  return user.id;
}

function postReschedulePoll(eventId: number) {
  return testApp.request
    .post('/scheduling-polls')
    .set(auth())
    .send({ gameId: testApp.seed.game.id, linkedEventId: eventId });
}

/** Open a reschedule poll on the event through the real endpoint. */
async function openReschedulePoll(eventId: number) {
  const res = await postReschedulePoll(eventId);
  expect(res.status).toBe(201);
  return {
    matchId: res.body.id as number,
    lineupId: res.body.lineupId as number,
  };
}

function cancelPoll(poll: { lineupId: number; matchId: number }) {
  return testApp.request
    .post(`/lineups/${poll.lineupId}/schedule/${poll.matchId}/cancel`)
    .set(auth())
    .send({ reason: 'Keeping the original time' });
}

async function matchRow(matchId: number) {
  const [row] = nonEmpty(
    await testApp.db
      .select({
        status: schema.communityLineupMatches.status,
        cancellationReason: schema.communityLineupMatches.cancellationReason,
      })
      .from(schema.communityLineupMatches)
      .where(eq(schema.communityLineupMatches.id, matchId)),
    `match ${matchId}`,
  );
  return row;
}

async function lineupStatus(lineupId: number): Promise<string> {
  const [row] = nonEmpty(
    await testApp.db
      .select({ status: schema.communityLineups.status })
      .from(schema.communityLineups)
      .where(eq(schema.communityLineups.id, lineupId)),
    `lineup ${lineupId}`,
  );
  return row.status;
}

async function reschedulingPollId(eventId: number): Promise<number | null> {
  const [row] = nonEmpty(
    await testApp.db
      .select({ pollId: schema.events.reschedulingPollId })
      .from(schema.events)
      .where(eq(schema.events.id, eventId)),
    `event ${eventId}`,
  );
  return row.pollId;
}

async function listedEventIds(): Promise<number[]> {
  const res = await testApp.request.get('/events').set(auth());
  expect(res.status).toBe(200);
  return (res.body.data as Array<{ id: number }>).map((e) => e.id);
}

/** The reasons on a user's "poll cancelled" notifications. */
async function pollCancelledReasons(userId: number): Promise<unknown[]> {
  const rows = await testApp.db
    .select({ payload: schema.notifications.payload })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.userId, userId),
        eq(schema.notifications.type, 'scheduling_poll'),
      ),
    );
  return rows
    .map((r) => r.payload as Record<string, unknown> | null)
    .filter((p) => p?.subtype === 'scheduling_poll_cancelled')
    .map((p) => p?.reason);
}

/** An open poll on a REGULAR (non-standalone) decided lineup. */
async function seedRegularLineupPoll() {
  const [lineup] = nonEmpty(
    await testApp.db
      .insert(schema.communityLineups)
      .values({
        title: 'Regular Lineup',
        createdBy: testApp.seed.adminUser.id,
        status: 'decided',
        publicSlug: generatePublicSlug(),
      })
      .returning(),
    'lineup',
  );
  const match = await insertSchedulingMatch(
    testApp.db,
    lineup.id,
    testApp.seed.game.id,
    undefined,
  );
  return { lineupId: lineup.id, matchId: match.id };
}

/** True once the event's card heal (embed re-sync) was asked for. */
const healedCard = (eventId: number) =>
  enqueue.mock.calls.some(([id, why]) => id === eventId && why === HEAL_REASON);

/** True once `UPDATED` was re-emitted for the event. */
const reemittedUpdate = (eventId: number) =>
  lifecycle.mock.calls.some(
    ([id, key]) => id === eventId && key === APP_EVENT_EVENTS.UPDATED,
  );

describe('Cancelling an event with an open reschedule poll (integration)', () => {
  it('closes the open reschedule poll and its carrier lineup', async () => {
    const eventId = await createEvent('Cancelled Mid-Poll');
    const poll = await openReschedulePoll(eventId);

    const res = await testApp.request
      .patch(`/events/${eventId}/cancel`)
      .set(auth())
      .send({ reason: 'Host is ill' });
    expect(res.status).toBe(200);

    // The card re-render is the last step of the close.
    await settle(() => fire.mock.calls.some(([id]) => id === poll.matchId));
    expect(await matchRow(poll.matchId)).toEqual({
      status: 'archived',
      cancellationReason: EVENT_CANCELLED_REASON,
    });
    expect(await lineupStatus(poll.lineupId)).toBe('archived');
    expect(await reschedulingPollId(eventId)).toBeNull();
    expect(fire.mock.calls.map(([id]) => id)).toContain(poll.matchId);
  });

  it('tells the voters why, and puts nothing back for the dead event', async () => {
    const eventId = await createEvent('Cancelled With Voters');
    const voter = await addSignedUpMember(eventId, 'event-cancel-voter');
    const poll = await openReschedulePoll(eventId);
    enqueue.mockClear();
    lifecycle.mockClear();

    await testApp.request
      .patch(`/events/${eventId}/cancel`)
      .set(auth())
      .send({});

    await settle(() => fire.mock.calls.some(([id]) => id === poll.matchId));
    expect(await pollCancelledReasons(voter)).toEqual([EVENT_CANCELLED_REASON]);
    // No Scheduled Event / card restore for an event that will not happen.
    expect(healedCard(eventId)).toBe(false);
    expect(reemittedUpdate(eventId)).toBe(false);
  });

  it('leaves a poll that already expired alone', async () => {
    const eventId = await createEvent('Expired Then Cancelled');
    const voter = await addSignedUpMember(eventId, 'expired-poll-voter');
    const expired = await openReschedulePoll(eventId);
    // What expiry leaves: the carrier archived and the link cleared, while
    // the match row stays `scheduling`.
    await testApp.db
      .update(schema.communityLineups)
      .set({ status: 'archived' })
      .where(eq(schema.communityLineups.id, expired.lineupId));
    await clearLinkedEventsByLineup(testApp.db, expired.lineupId);
    const open = await openReschedulePoll(eventId);

    await testApp.request
      .patch(`/events/${eventId}/cancel`)
      .set(auth())
      .send({});

    await settle(() => fire.mock.calls.some(([id]) => id === open.matchId));
    expect((await matchRow(open.matchId)).status).toBe('archived');
    expect(await matchRow(expired.matchId)).toEqual({
      status: 'scheduling',
      cancellationReason: null,
    });
    // One DM, for the poll that was open — none for the one that had ended.
    expect(await pollCancelledReasons(voter)).toEqual([EVENT_CANCELLED_REASON]);
    expect(fire.mock.calls.map(([id]) => id)).not.toContain(expired.matchId);
  });

  it('leaves an open poll on another event alone', async () => {
    const cancelled = await createEvent('Cancelled Event');
    const other = await createEvent('Other Event');
    const cancelledPoll = await openReschedulePoll(cancelled);
    const otherPoll = await openReschedulePoll(other);

    await testApp.request
      .patch(`/events/${cancelled}/cancel`)
      .set(auth())
      .send({});

    await settle(() =>
      fire.mock.calls.some(([id]) => id === cancelledPoll.matchId),
    );
    expect((await matchRow(otherPoll.matchId)).status).toBe('scheduling');
    expect(await lineupStatus(otherPoll.lineupId)).toBe('decided');
    expect(await reschedulingPollId(other)).toBe(otherPoll.matchId);
  });
});

describe('Cancelling an open reschedule poll (integration)', () => {
  it('releases the event at once, at its original time', async () => {
    const eventId = await createEvent('Poll Cancelled');
    const poll = await openReschedulePoll(eventId);
    expect(await listedEventIds()).not.toContain(eventId);

    const res = await cancelPoll(poll);

    expect(res.status).toBe(200);
    expect(await reschedulingPollId(eventId)).toBeNull();
    expect((await matchRow(poll.matchId)).status).toBe('archived');
    expect(await lineupStatus(poll.lineupId)).toBe('archived');
    expect(await listedEventIds()).toContain(eventId);
  });

  it('restores the event card and Scheduled Event', async () => {
    const eventId = await createEvent('Poll Cancelled Heal');
    const poll = await openReschedulePoll(eventId);
    enqueue.mockClear();
    lifecycle.mockClear();

    expect((await cancelPoll(poll)).status).toBe(200);

    expect(healedCard(eventId)).toBe(true);
    expect(reemittedUpdate(eventId)).toBe(true);
  });

  it('lets the event be signed up for and polled again', async () => {
    const eventId = await createEvent('Poll Again');
    const first = await openReschedulePoll(eventId);
    expect((await cancelPoll(first)).status).toBe(200);

    const signup = await testApp.request
      .post(`/events/${eventId}/signup`)
      .set(auth())
      .send({});
    const second = await postReschedulePoll(eventId);

    expect(signup.status).toBe(201);
    expect(second.status).toBe(201);
    expect(await reschedulingPollId(eventId)).toBe(second.body.id);
  });

  it('unsticks a poll whose event was already cancelled, without a restore', async () => {
    // The production state: the event was cancelled while its poll stayed
    // open, so the link still points at the poll.
    const eventId = await createEvent('Cancelled Before Fix');
    const poll = await openReschedulePoll(eventId);
    await testApp.db
      .update(schema.events)
      .set({ cancelledAt: new Date() })
      .where(eq(schema.events.id, eventId));
    enqueue.mockClear();
    lifecycle.mockClear();

    expect((await cancelPoll(poll)).status).toBe(200);

    expect(await reschedulingPollId(eventId)).toBeNull();
    expect(await lineupStatus(poll.lineupId)).toBe('archived');
    expect(healedCard(eventId)).toBe(false);
    expect(reemittedUpdate(eventId)).toBe(false);
  });

  it('does not archive a regular lineup when one of its polls is cancelled', async () => {
    const poll = await seedRegularLineupPoll();

    const res = await cancelPoll(poll);

    expect(res.status).toBe(200);
    expect((await matchRow(poll.matchId)).status).toBe('archived');
    expect(await lineupStatus(poll.lineupId)).toBe('decided');
  });
});

describe('A reschedule link is cleared only by the poll it names (integration)', () => {
  /** An older poll on the event whose link a NEWER poll now holds. */
  async function seedOlderAndNewerPoll() {
    const eventId = await createEvent('Two Polls');
    const older = await openReschedulePoll(eventId);
    const lineup = await insertDecidedLineup(
      testApp.db,
      testApp.seed.adminUser.id,
      eventId,
      null,
    );
    const match = await insertSchedulingMatch(
      testApp.db,
      lineup.id,
      testApp.seed.game.id,
      eventId,
    );
    await testApp.db
      .update(schema.events)
      .set({ reschedulingPollId: match.id })
      .where(eq(schema.events.id, eventId));
    return {
      eventId,
      older,
      newer: { matchId: match.id, lineupId: lineup.id },
    };
  }

  it("an older poll's archive leaves the newer poll's link", async () => {
    const { eventId, older, newer } = await seedOlderAndNewerPoll();

    const cleared = await clearLinkedEventsByLineup(testApp.db, older.lineupId);

    expect(cleared).toEqual([]);
    expect(await reschedulingPollId(eventId)).toBe(newer.matchId);
  });

  it("an older poll's lock-in leaves the newer poll's link", async () => {
    const { eventId, older, newer } = await seedOlderAndNewerPoll();

    const result = await completeStandalonePoll(testApp.db, older.matchId);

    expect(result.ok).toBe(true);
    expect((await matchRow(older.matchId)).status).toBe('scheduled');
    expect(await reschedulingPollId(eventId)).toBe(newer.matchId);
  });

  it("an older poll's cancel leaves the newer poll's link", async () => {
    const { eventId, older, newer } = await seedOlderAndNewerPoll();

    expect((await cancelPoll(older)).status).toBe(200);

    expect(await lineupStatus(older.lineupId)).toBe('archived');
    expect(await reschedulingPollId(eventId)).toBe(newer.matchId);
    expect(await listedEventIds()).not.toContain(eventId);
  });

  it("the newer poll's own archive clears the link and reports the event", async () => {
    const { eventId, newer } = await seedOlderAndNewerPoll();

    const cleared = await clearLinkedEventsByLineup(testApp.db, newer.lineupId);

    expect(cleared).toEqual([eventId]);
    expect(await reschedulingPollId(eventId)).toBeNull();
  });
});
