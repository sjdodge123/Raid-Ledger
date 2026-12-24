/**
 * ROK-2465 — `reschedulingPoll` on the event detail responses, against a real
 * database: `GET /events/:id` and `GET /events/:id/detail` (what the event page
 * reads). Set only while the poll still takes votes, so a stale
 * `reschedulingPollId` never links to a closed poll.
 */
import type { EventResponseDto } from '@raid-ledger/contract';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  loginAsAdmin,
  truncateAllTables,
} from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import { generatePublicSlug } from '../lineups/public-lineup-slug.helpers';

const HOUR_MS = 60 * 60 * 1000;

interface PollShape {
  deadline?: Date | null;
  lineupStatus?: 'decided' | 'archived';
  matchStatus?: 'scheduling' | 'scheduled';
  /** Hour offset of the poll's only proposed time; omit for none. */
  slotHours?: number;
}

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

const hoursFromNow = (h: number): Date => new Date(Date.now() + h * HOUR_MS);

async function insertLineup(shape: PollShape): Promise<number> {
  const [lineup] = nonEmpty(
    await testApp.db
      .insert(schema.communityLineups)
      .values({
        title: 'Reschedule poll',
        status: shape.lineupStatus ?? 'decided',
        visibility: 'public',
        createdBy: testApp.seed.adminUser.id,
        includeSchedulingPhase: true,
        phaseDeadline:
          shape.deadline === undefined ? hoursFromNow(48) : shape.deadline,
        phaseDurationOverride: { standalone: true },
        publicSlug: generatePublicSlug(),
        publicShareEnabled: false,
      })
      .returning(),
    'lineup',
  );
  return lineup.id;
}

async function mkPoll(shape: PollShape = {}) {
  const lineupId = await insertLineup(shape);
  const [match] = nonEmpty(
    await testApp.db
      .insert(schema.communityLineupMatches)
      .values({
        lineupId,
        gameId: testApp.seed.game.id,
        status: shape.matchStatus ?? 'scheduling',
        thresholdMet: true,
        voteCount: 1,
      })
      .returning(),
    'match',
  );
  if (shape.slotHours !== undefined) {
    await testApp.db.insert(schema.communityLineupScheduleSlots).values({
      matchId: match.id,
      proposedTime: hoursFromNow(shape.slotHours),
      suggestedBy: 'user',
    });
  }
  return { matchId: match.id, lineupId };
}

async function mkEvent(
  reschedulingPollId: number | null,
  cancelled = false,
): Promise<number> {
  const [event] = nonEmpty(
    await testApp.db
      .insert(schema.events)
      .values({
        title: 'Raid night',
        creatorId: testApp.seed.adminUser.id,
        gameId: testApp.seed.game.id,
        duration: [hoursFromNow(72), hoursFromNow(74)],
        reschedulingPollId,
        cancelledAt: cancelled ? new Date() : null,
      })
      .returning(),
    'event',
  );
  return event.id;
}

async function getJson(path: string): Promise<unknown> {
  const res = await testApp.request
    .get(path)
    .set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  return res.body as unknown;
}

async function getEvent(id: number): Promise<EventResponseDto> {
  return (await getJson(`/events/${id}`)) as EventResponseDto;
}

describe('event detail — reschedulingPoll (ROK-2465)', () => {
  it('links an open poll on both detail routes, closing at the lineup deadline', async () => {
    const deadline = hoursFromNow(48);
    const poll = await mkPoll({ deadline, slotHours: 24 });
    const id = await mkEvent(poll.matchId);
    const expected = { ...poll, closesAt: deadline.toISOString() };
    expect((await getEvent(id)).reschedulingPoll).toEqual(expected);
    const detail = (await getJson(`/events/${id}/detail`)) as {
      event: EventResponseDto;
    };
    expect(detail.event.reschedulingPoll).toEqual(expected);
  });

  it('has closesAt null when the poll has no deadline', async () => {
    const poll = await mkPoll({ deadline: null });
    const id = await mkEvent(poll.matchId);
    expect((await getEvent(id)).reschedulingPoll).toEqual({
      ...poll,
      closesAt: null,
    });
  });

  it.each<[string, PollShape]>([
    ['expired', { deadline: hoursFromNow(-1) }],
    ['archived', { lineupStatus: 'archived' }],
    ['locked in', { matchStatus: 'scheduled' }],
    ['out of future times', { slotHours: -2 }],
  ])('is null when the poll is %s, though the id is set', async (_, shape) => {
    const { matchId } = await mkPoll(shape);
    const event = await getEvent(await mkEvent(matchId));
    expect(event.reschedulingPollId).toBe(matchId);
    expect(event).toHaveProperty('reschedulingPoll', null);
  });

  it('is null on a cancelled event whose poll is still open', async () => {
    const { matchId } = await mkPoll();
    const event = await getEvent(await mkEvent(matchId, true));
    expect(event).toHaveProperty('reschedulingPoll', null);
  });

  it('is absent when the event has no poll', async () => {
    const event = await getEvent(await mkEvent(null));
    expect(event.reschedulingPollId).toBeNull();
    expect(event.reschedulingPoll ?? null).toBeNull();
  });
});
