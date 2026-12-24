/**
 * ROK-2418 — cancelling the event a poll locked in re-renders that poll's
 * card (channel card + hub forum starter share `renderMatch`) as
 * `■ EVENT CANCELLED`, greyed out. Before the fix nothing in `lineups`
 * listened for `event.cancelled`, so the card kept saying `LOCKED IN`.
 *
 * Regression proof: drop `SchedulingPollEventCancelListener` from
 * `SchedulingModule.providers` and "re-renders the locked-in poll" times out
 * naming the missing re-render; revert the render change and the author
 * assertion fails with `● LOCKED IN · …`.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../../common/testing/integration-helpers';
import * as schema from '../../drizzle/schema';
import { at, defined, nonEmpty } from '../../common/testing/narrow';
import { generatePublicSlug } from '../public-lineup-slug.helpers';
import { SchedulingPollEmbedService } from './scheduling-poll-embed.service';
import { SchedulingPollForumCard } from './scheduling-poll-forum-card';

const FUTURE_SLOT = new Date('2099-10-10T21:00:00.000Z');
const SYSTEM_SLATE = 0x64748b;

/** Poll until `check` is true, or fail naming what never happened. */
async function waitFor(check: () => boolean, label: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('Poll card after its event is cancelled (integration, ROK-2418)', () => {
  let testApp: TestApp;
  let adminToken: string;
  /**
   * Stubbed before every test so neither the lock-in nor the cancel enqueues
   * a real BullMQ embed job that would outlive the test's truncate. The
   * render assertions call `renderMatch` directly and need no queue.
   */
  let fire: jest.SpyInstance<void, [matchId: number]>;

  beforeAll(async () => {
    testApp = await getTestApp();
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  });

  beforeEach(() => {
    fire = jest
      .spyOn(testApp.app.get(SchedulingPollEmbedService), 'fireUpdateEmbed')
      .mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    testApp.seed = await truncateAllTables(testApp.db);
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
  });

  /** Seed an open poll with one voted future slot (admin = organiser). */
  async function seedPoll() {
    const [lineup] = nonEmpty(
      await testApp.db
        .insert(schema.communityLineups)
        .values({
          title: 'Valheim',
          createdBy: testApp.seed.adminUser.id,
          status: 'decided',
          visibility: 'public',
          publicSlug: generatePublicSlug(),
        })
        .returning(),
      'lineup',
    );
    const [match] = nonEmpty(
      await testApp.db
        .insert(schema.communityLineupMatches)
        .values({
          lineupId: lineup.id,
          gameId: testApp.seed.game.id,
          status: 'scheduling',
          thresholdMet: true,
          voteCount: 1,
        })
        .returning(),
      'match',
    );
    await testApp.db.insert(schema.communityLineupMatchMembers).values({
      matchId: match.id,
      userId: testApp.seed.adminUser.id,
      source: 'voted' as const,
    });
    const [slot] = nonEmpty(
      await testApp.db
        .insert(schema.communityLineupScheduleSlots)
        .values({
          matchId: match.id,
          proposedTime: FUTURE_SLOT,
          suggestedBy: 'system' as const,
        })
        .returning(),
      'slot',
    );
    await testApp.db
      .insert(schema.communityLineupScheduleVotes)
      .values({ slotId: slot.id, userId: testApp.seed.adminUser.id });
    return { lineupId: lineup.id, matchId: match.id, slotId: slot.id };
  }

  /** Lock the poll in through the real endpoint; returns the event id. */
  async function lockIn(poll: Awaited<ReturnType<typeof seedPoll>>) {
    const res = await testApp.request
      .post(`/lineups/${poll.lineupId}/schedule/${poll.matchId}/create-event`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ slotId: poll.slotId });
    expect(res.status).toBe(201);
    return defined(res.body.eventId as number | undefined, 'eventId');
  }

  async function renderCard(matchId: number) {
    const [match] = await testApp.db
      .select()
      .from(schema.communityLineupMatches)
      .where(eq(schema.communityLineupMatches.id, matchId));
    const card = testApp.app.get(SchedulingPollForumCard, { strict: false });
    const embed = await card.renderMatch(defined(match, 'match row'));
    if (!embed) throw new Error(`renderMatch(${matchId}) returned no embed`);
    return embed.toJSON();
  }

  it('re-renders the locked-in poll when its event is cancelled (AC5)', async () => {
    const poll = await seedPoll();
    const eventId = await lockIn(poll);
    fire.mockClear(); // only the cancel's re-render counts

    const res = await testApp.request
      .patch(`/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Host is ill' });
    expect(res.status).toBe(200);

    await waitFor(
      () => fire.mock.calls.some(([id]) => id === poll.matchId),
      `fireUpdateEmbed(${poll.matchId}) after cancelling event ${eventId}`,
    );
    expect(fire.mock.calls.map(([id]) => id)).toEqual([poll.matchId]);
  });

  it('only re-renders a locked-in poll: it stays locked in, its lineup stays open', async () => {
    const poll = await seedPoll();
    const eventId = await lockIn(poll);
    fire.mockClear();

    await testApp.request
      .patch(`/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    await waitFor(
      () => fire.mock.calls.some(([id]) => id === poll.matchId),
      `fireUpdateEmbed(${poll.matchId}) after cancelling event ${eventId}`,
    );
    const [match] = await testApp.db
      .select()
      .from(schema.communityLineupMatches)
      .where(eq(schema.communityLineupMatches.id, poll.matchId));
    const [lineup] = await testApp.db
      .select()
      .from(schema.communityLineups)
      .where(eq(schema.communityLineups.id, poll.lineupId));
    expect(match?.status).toBe('scheduled');
    expect(match?.cancellationReason).toBeNull();
    expect(lineup?.status).toBe('decided');
  });

  it('renders the card as EVENT CANCELLED, greyed out (AC1, AC2, AC4)', async () => {
    const poll = await seedPoll();
    const eventId = await lockIn(poll);
    expect((await renderCard(poll.matchId)).author?.name).toMatch(
      /^● LOCKED IN/,
    );

    await testApp.request
      .patch(`/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    const embed = await renderCard(poll.matchId);
    expect(embed.author?.name).toMatch(/^■ EVENT CANCELLED · \S/);
    expect(embed.color).toBe(SYSTEM_SLATE);
    expect(embed.description).toContain('but that event was cancelled');
    expect(embed.description).not.toContain('Vote for the best time to play!');
  });

  it('leaves polls on other events alone (AC7)', async () => {
    const first = await seedPoll();
    const second = await seedPoll();
    const firstEvent = await lockIn(first);
    await lockIn(second);
    fire.mockClear(); // only the cancel's re-render counts

    await testApp.request
      .patch(`/events/${firstEvent}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    await waitFor(() => fire.mock.calls.length > 0, 'the first re-render');
    expect(at(fire.mock.calls, 0)[0]).toBe(first.matchId);
    expect(fire.mock.calls.map(([id]) => id)).not.toContain(second.matchId);
  });
});
