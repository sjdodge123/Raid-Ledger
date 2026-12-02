/**
 * ROK-2326 — `POST /lfg/:gameId/convert` accepts only a LIVE target the
 * caller owns or joined: an event that is this game's, not cancelled and not
 * yet ended; a poll that is this game's and still open. Every miss is the
 * SAME 404 body, so the endpoint never says whether an id exists, belongs to
 * another game, or belongs to someone else. The target check runs BEFORE the
 * group check, so a 403 ("not in the group") is only reachable for a target
 * that passed.
 */
import { eq } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { at } from '../common/testing/narrow';
import {
  createGame,
  createLineupMatch,
  createMembers,
  insertEventSignup,
  insertOwnedEvent,
  readIntent,
  type LfgMember,
} from './lfg.integration.spec-helpers';

const HOUR_MS = 3_600_000;
const MISSING_ID = 987_654;

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

async function raiseHand(m: LfgMember, gameId: number): Promise<void> {
  const res = await testApp.request
    .post('/lfg')
    .set('Authorization', `Bearer ${m.token}`)
    .send({ gameId });
  expect(res.status).toBe(201);
}

function convert(m: LfgMember, gameId: number, body: object) {
  return testApp.request
    .post(`/lfg/${gameId}/convert`)
    .set('Authorization', `Bearer ${m.token}`)
    .send(body);
}

async function statusOf(userId: number, gameId: number): Promise<unknown> {
  return (await readIntent(testApp, userId, gameId))?.status;
}

/** Caller `a` holds a live hand on `game`; `s` is a stranger with none. */
async function setup() {
  const [a, s] = await createMembers(testApp, 'alpha', 'stranger');
  const game = await createGame(testApp, 'Target Game');
  const other = await createGame(testApp, 'Other Target Game');
  await raiseHand(a, game.id);
  return { a, s, game, other };
}

describe('convert target — one 404 for every unusable event (ROK-2326)', () => {
  it('ended, cancelled, other-game, stranger-owned and missing events share one 404 body', async () => {
    const { a, s, game, other } = await setup();
    const targets: Array<[string, number]> = [
      ['missing', MISSING_ID],
      [
        'ended',
        await insertOwnedEvent(testApp, a.userId, game.id, {
          startOffsetMs: -5 * HOUR_MS,
          durationMs: 2 * HOUR_MS,
        }),
      ],
      [
        'cancelled',
        await insertOwnedEvent(testApp, a.userId, game.id, { cancelled: true }),
      ],
      ['other game', await insertOwnedEvent(testApp, a.userId, other.id)],
      ['stranger-owned', await insertOwnedEvent(testApp, s.userId, game.id)],
    ];

    const seen: Array<[string, number, unknown]> = [];
    for (const [label, eventId] of targets) {
      const res = await convert(a, game.id, { eventId });
      seen.push([label, res.status, res.body]);
    }

    const reference = at(seen, 0)[2];
    expect(reference).toMatchObject({
      statusCode: 404,
      message: 'Conversion target not found',
    });
    expect(seen).toEqual(targets.map(([label]) => [label, 404, reference]));
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });

  it("converts into a stranger's event the caller has joined (signed up)", async () => {
    const { a, s, game } = await setup();
    const eventId = await insertOwnedEvent(testApp, s.userId, game.id);
    await insertEventSignup(testApp, eventId, a.userId);

    const res = await convert(a, game.id, { eventId });

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
    const row = await readIntent(testApp, a.userId, game.id);
    expect([row?.status, row?.converted_to_event_id]).toEqual([
      'converted',
      eventId,
    ]);
  });

  it('converts into an event that started but has not ended yet', async () => {
    const { a, game } = await setup();
    const eventId = await insertOwnedEvent(testApp, a.userId, game.id, {
      startOffsetMs: -HOUR_MS,
      durationMs: 3 * HOUR_MS,
    });

    const res = await convert(a, game.id, { eventId });

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
  });
});

describe('convert target — declined signups and extended events (ROK-2326)', () => {
  it("404s a stranger's event the caller declined, with the same body", async () => {
    const { a, s, game } = await setup();
    const eventId = await insertOwnedEvent(testApp, s.userId, game.id);
    await insertEventSignup(testApp, eventId, a.userId, 'declined');

    const res = await convert(a, game.id, { eventId });
    const missing = await convert(a, game.id, { eventId: MISSING_ID });

    expect([res.status, res.body]).toEqual([404, missing.body]);
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });

  it('converts into an extended event whose scheduled end has passed', async () => {
    const { a, game } = await setup();
    const eventId = await insertOwnedEvent(testApp, a.userId, game.id, {
      startOffsetMs: -3 * HOUR_MS,
      durationMs: 2 * HOUR_MS,
      extendedUntilOffsetMs: HOUR_MS,
    });

    const res = await convert(a, game.id, { eventId });

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
  });

  it('404s an ended ad-hoc session whose extension has not elapsed, same body', async () => {
    const { a, game } = await setup();
    const eventId = await insertOwnedEvent(testApp, a.userId, game.id, {
      startOffsetMs: -3 * HOUR_MS,
      durationMs: 2 * HOUR_MS,
      extendedUntilOffsetMs: HOUR_MS,
      adHocStatus: 'ended',
    });

    const res = await convert(a, game.id, { eventId });
    const missing = await convert(a, game.id, { eventId: MISSING_ID });

    expect([res.status, res.body]).toEqual([404, missing.body]);
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });
});

describe('convert target — polls (ROK-2326)', () => {
  it('404s a closed poll and a poll whose lineup is archived, same body as a missing one', async () => {
    const { a, game } = await setup();
    const closed = await createLineupMatch(testApp, a.userId, game.id);
    await testApp.db
      .update(schema.communityLineupMatches)
      .set({ status: 'scheduled' })
      .where(eq(schema.communityLineupMatches.id, closed));
    const archived = await createLineupMatch(testApp, a.userId, game.id);
    await archiveLineupOf(archived);

    const missing = await convert(a, game.id, { pollId: MISSING_ID });
    const results: Array<[number, unknown]> = [];
    for (const pollId of [closed, archived]) {
      const res = await convert(a, game.id, { pollId });
      results.push([res.status, res.body]);
    }

    expect(missing.status).toBe(404);
    expect(results).toEqual([
      [404, missing.body],
      [404, missing.body],
    ]);
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });
});

describe('convert target — poll lifecycle (ROK-2326)', () => {
  it('404s a poll past its deadline, or whose every time has passed, same body', async () => {
    const { a, game } = await setup();
    const expired = await createLineupMatch(testApp, a.userId, game.id);
    await setLineupOf(expired, {
      phaseDeadline: new Date(Date.now() - HOUR_MS),
    });
    const timesPassed = await createLineupMatch(testApp, a.userId, game.id);
    await testApp.db.insert(schema.communityLineupScheduleSlots).values({
      matchId: timesPassed,
      proposedTime: new Date(Date.now() - HOUR_MS),
      suggestedBy: 'user',
    });

    const missing = await convert(a, game.id, { pollId: MISSING_ID });
    const results: Array<[number, unknown]> = [];
    for (const pollId of [expired, timesPassed]) {
      const res = await convert(a, game.id, { pollId });
      results.push([res.status, res.body]);
    }

    expect(results).toEqual([
      [404, missing.body],
      [404, missing.body],
    ]);
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });

  it('converts into an open poll with a future deadline and a future time', async () => {
    const { a, game } = await setup();
    const pollId = await createLineupMatch(testApp, a.userId, game.id);
    await setLineupOf(pollId, {
      phaseDeadline: new Date(Date.now() + HOUR_MS),
    });
    await testApp.db.insert(schema.communityLineupScheduleSlots).values([
      {
        matchId: pollId,
        proposedTime: new Date(Date.now() - HOUR_MS),
        suggestedBy: 'user',
      },
      {
        matchId: pollId,
        proposedTime: new Date(Date.now() + HOUR_MS),
        suggestedBy: 'user',
      },
    ]);

    const res = await convert(a, game.id, { pollId });

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
  });
});

describe('convert target — poll ownership (ROK-2326)', () => {
  it("converts into the caller's own open poll", async () => {
    const { a, game } = await setup();
    const pollId = await createLineupMatch(testApp, a.userId, game.id);

    const res = await convert(a, game.id, { pollId });

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
    const row = await readIntent(testApp, a.userId, game.id);
    expect(row?.converted_to_poll_id).toBe(pollId);
  });

  it("converts into a stranger's open poll the caller joined (match member)", async () => {
    const { a, s, game } = await setup();
    const pollId = await createLineupMatch(testApp, s.userId, game.id);
    await testApp.db
      .insert(schema.communityLineupMatchMembers)
      .values({ matchId: pollId, userId: a.userId, source: 'voted' });

    const res = await convert(a, game.id, { pollId });

    expect([res.status, res.body]).toEqual([201, { converted: 1 }]);
    const row = await readIntent(testApp, a.userId, game.id);
    expect(row?.converted_to_poll_id).toBe(pollId);
  });

  it("404s a stranger's poll the caller never joined", async () => {
    const { a, s, game } = await setup();
    const pollId = await createLineupMatch(testApp, s.userId, game.id);

    const res = await convert(a, game.id, { pollId });

    expect(res.status).toBe(404);
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });
});

describe('convert target — the target check runs before the group check (ROK-2326)', () => {
  it("a non-member gets 404 on a stranger's event, and 403 only on their own", async () => {
    const { a, s, game } = await setup();
    const [outsider] = await createMembers(testApp, 'outsider');
    const strangers = await insertOwnedEvent(testApp, s.userId, game.id);
    const own = await insertOwnedEvent(testApp, outsider.userId, game.id);

    const foreign = await convert(outsider, game.id, { eventId: strangers });
    const mine = await convert(outsider, game.id, { eventId: own });

    expect(foreign.status).toBe(404);
    expect(mine.status).toBe(403);
    expect(await statusOf(a.userId, game.id)).toBe('active');
  });
});

/** Patch the lineup owning `matchId`. */
async function setLineupOf(
  matchId: number,
  patch: Partial<typeof schema.communityLineups.$inferInsert>,
): Promise<void> {
  const [match] = await testApp.db
    .select({ lineupId: schema.communityLineupMatches.lineupId })
    .from(schema.communityLineupMatches)
    .where(eq(schema.communityLineupMatches.id, matchId));
  if (match === undefined) throw new Error(`match ${matchId} not found`);
  await testApp.db
    .update(schema.communityLineups)
    .set(patch)
    .where(eq(schema.communityLineups.id, match.lineupId));
}

/** Flip the lineup owning `matchId` to `archived`. */
async function archiveLineupOf(matchId: number): Promise<void> {
  await setLineupOf(matchId, { status: 'archived' });
}
