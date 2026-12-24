/**
 * `@event` in a scheduling poll's thread against a real database: who is
 * pinged (match members, voters and, for a reschedule poll, the linked
 * event's roster), who may ping, when a poll is closed to pings, and the web
 * reply route end to end. Regression: poll threads used to ignore `@event`.
 */
import { randomBytes } from 'crypto';
import type { EventDiscussionReplyCreated } from '@raid-ledger/contract';
import { and, eq, sql } from 'drizzle-orm';
import { nonEmpty } from '../../../common/testing/narrow';
import * as schema from '../../../drizzle/schema';
import {
  as,
  bootDiscussion,
  newScene,
  resetThrottles,
  type Actor,
  type DiscussionCtx,
} from '../event-discussion/event-discussion.test-fixtures';
import { syncPollDiscussion } from '../subject-discussion/poll-discussion.sync';
import { pollPagePath } from './roster-ping.copy';
import {
  findRosterPingPoll,
  listPollPingRecipients,
} from './roster-ping.poll.queries';

let ctx: DiscussionCtx;

beforeAll(async () => {
  ctx = await bootDiscussion('pollping');
});

beforeEach(() => {
  resetThrottles(ctx);
});

const db = () => ctx.posts.testApp.db;
const HOUR = 3_600_000;

type LineupValues = typeof schema.communityLineups.$inferInsert;
type MatchValues = typeof schema.communityLineupMatches.$inferInsert;

interface PollIds {
  lineupId: number;
  matchId: number;
}

async function newPoll(
  lineup: Partial<LineupValues> = {},
  match: Partial<MatchValues> = {},
): Promise<PollIds> {
  const [l] = nonEmpty(
    await db()
      .insert(schema.communityLineups)
      .values({
        title: 'Poll ping',
        status: 'decided',
        createdBy: ctx.ids.admin,
        publicSlug: randomBytes(8).toString('hex'),
        ...lineup,
      })
      .returning(),
    'lineup',
  );
  const [m] = nonEmpty(
    await db()
      .insert(schema.communityLineupMatches)
      .values({
        lineupId: l.id,
        gameId: ctx.posts.testApp.seed.game.id,
        status: 'scheduling',
        ...match,
      })
      .returning(),
    'match',
  );
  return { lineupId: l.id, matchId: m.id };
}

async function join(matchId: number, who: Actor): Promise<void> {
  await db()
    .insert(schema.communityLineupMatchMembers)
    .values({ matchId, userId: ctx.ids[who], source: 'added' });
}

async function vote(matchId: number, who: Actor): Promise<void> {
  const [slot] = nonEmpty(
    await db()
      .insert(schema.communityLineupScheduleSlots)
      .values({
        matchId,
        proposedTime: new Date(Date.now() + 24 * HOUR),
        suggestedBy: 'system',
      })
      .returning(),
    'slot',
  );
  await db()
    .insert(schema.communityLineupScheduleVotes)
    .values({ slotId: slot.id, userId: ctx.ids[who] });
}

/** The distinct accounts a ping reaches, sorted. */
async function audience(
  matchId: number,
  linkedEventId: number | null,
): Promise<(number | null)[]> {
  const rows = await listPollPingRecipients(db(), matchId, linkedEventId);
  return [...new Set(rows.map((r) => r.userId))].sort();
}

const idsOf = (...who: Actor[]) => who.map((w) => ctx.ids[w]).sort();

describe('listPollPingRecipients', () => {
  it('a plain poll → its members and voters', async () => {
    const { matchId } = await newPoll();
    await join(matchId, 'bench');
    await vote(matchId, 'pug');
    await expect(audience(matchId, null)).resolves.toEqual(
      idsOf('bench', 'pug'),
    );
  });

  it('a reschedule poll also reaches the event roster that never joined it', async () => {
    const s = await newScene(ctx);
    const { matchId } = await newPoll({}, { linkedEventId: s.eventId });
    await join(matchId, 'outsider');
    const reached = await audience(matchId, s.eventId);
    expect(reached).toEqual(
      expect.arrayContaining(idsOf('outsider', 'signed', 'bench', 'tentative')),
    );
  });
});

describe('findRosterPingPoll', () => {
  const find = (matchId: number) =>
    findRosterPingPoll(db(), matchId, new Date());

  it('an open poll → its lineup and linked event', async () => {
    const { lineupId, matchId } = await newPoll();
    await expect(find(matchId)).resolves.toMatchObject({
      lineupId,
      linkedEventId: null,
    });
  });

  it.each<[string, Partial<LineupValues>, Partial<MatchValues>]>([
    ['private', { visibility: 'private' }, {}],
    ['not opened yet', {}, { status: 'suggested' }],
    ['locked in', {}, { status: 'scheduled' }],
    ['expired', { phaseDeadline: new Date(Date.now() - HOUR) }, {}],
  ])('a poll that is %s → null', async (_label, lineup, match) => {
    const { matchId } = await newPoll(lineup, match);
    await expect(find(matchId)).resolves.toBeNull();
  });
});

describe('@event on the web poll reply route', () => {
  it('pings the poll and the bell links the poll page', async () => {
    const s = await newScene(ctx);
    const poll = await newPoll({ guildId: s.guildId });
    await join(poll.matchId, 'signed');
    await join(poll.matchId, 'bench');
    await syncPollDiscussion(db(), poll.matchId);
    const path = `/scheduling-polls/${poll.matchId}/discussion/replies`;
    const res = await as(ctx, 'signed', 'post', path, { body: '@event vote' });
    expect(res.status).toBe(201);
    const reply = res.body as EventDiscussionReplyCreated;
    expect(reply.rosterPing).toEqual({ status: 'sent', pinged: 1 });
    const n = schema.notifications;
    const rows = await db()
      .select({ userId: n.userId, payload: n.payload })
      .from(n)
      .where(
        and(
          eq(n.type, 'event_roster_ping'),
          sql`${n.payload}->>'rosterPingMatchId' = ${String(poll.matchId)}`,
        ),
      );
    expect(rows).toEqual([
      {
        userId: ctx.ids.bench,
        payload: {
          link: pollPagePath(poll.lineupId, poll.matchId),
          rosterPingMatchId: poll.matchId,
        },
      },
    ]);
  });
});
