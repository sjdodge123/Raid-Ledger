/**
 * ROK-2419 AC6 — where a poll / lineup closing line goes once its hub has
 * no bound forum: the RL hub thread wins only while its hub keeps its own
 * route; an unbound, visible hub's subject closes in its registry post.
 */
import type { EventPlanningPostSelect } from '../../../drizzle/schema/event-planning-posts';
import * as lineupReads from '../subject-discussion/lineup-discussion.queries';
import * as pollReads from '../subject-discussion/poll-discussion.queries';
import * as hubFacts from './event-planning-posts.hub';
import * as planningReads from './event-planning-posts.queries';
import { resolveClosingTarget } from './hub-forum-discord-closing-lines.target';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('../subject-discussion/poll-discussion.queries', () => ({
  findLivePollThread: jest.fn(),
}));
jest.mock('../subject-discussion/lineup-discussion.queries', () => ({
  findLiveLineupThread: jest.fn(),
}));
jest.mock('./event-planning-posts.hub', () => ({
  findPlanningPoll: jest.fn(),
  findPlanningLineup: jest.fn(),
}));
jest.mock('./event-planning-posts.queries', () => ({
  findLivePlanningPost: jest.fn(),
  markPlanningPostDeleted: jest.fn(),
}));

type PlanningPoll = Awaited<ReturnType<typeof hubFacts.findPlanningPoll>>;
type PlanningLineup = Awaited<ReturnType<typeof hubFacts.findPlanningLineup>>;

const mocked = {
  pollThread: jest.mocked(pollReads.findLivePollThread),
  lineupThread: jest.mocked(lineupReads.findLiveLineupThread),
  poll: jest.mocked(hubFacts.findPlanningPoll),
  lineup: jest.mocked(hubFacts.findPlanningLineup),
  post: jest.mocked(planningReads.findLivePlanningPost),
};
const db = {} as ForumDiscordDb;

function poll(hubAllowsPost: boolean, visibility = 'public'): PlanningPoll {
  const row = { matchId: 7, guildId: 3, visibility, hubAllowsPost };
  return row as unknown as PlanningPoll;
}

function lineup(hubAllowsPost: boolean): PlanningLineup {
  const row = { lineupId: 9, guildId: 3, visibility: 'public' };
  const full = { ...row, standalone: false, hubAllowsPost };
  return full as unknown as PlanningLineup;
}

function livePost(): EventPlanningPostSelect {
  const row = { id: 41, discordThreadId: 'plan-41' };
  return {
    ...row,
    discordDeletedAt: null,
    discordLockedAt: null,
  } as unknown as EventPlanningPostSelect;
}

beforeEach(() => {
  jest.clearAllMocks();
  mocked.pollThread.mockResolvedValue({ id: 5 } as never);
  mocked.lineupThread.mockResolvedValue({ id: 6 } as never);
  mocked.post.mockResolvedValue(livePost());
});

describe('resolveClosingTarget — unbound hub (ROK-2419 AC6)', () => {
  it('a bound hub keeps its hub thread', async () => {
    mocked.poll.mockResolvedValue(poll(false));
    const target = await resolveClosingTarget(db, 'poll', 7);
    expect(target).toEqual({ kind: 'hub', threadId: 5 });
  });

  it('an unbound hub poll closes in its registry post, not the RL thread', async () => {
    mocked.poll.mockResolvedValue(poll(true));
    const target = await resolveClosingTarget(db, 'poll', 7);
    expect(target).toEqual({
      kind: 'planning',
      postId: 41,
      discordThreadId: 'plan-41',
      closed: false,
    });
  });

  it('an unbound hub lineup closes in its registry post', async () => {
    mocked.lineup.mockResolvedValue(lineup(true));
    const target = await resolveClosingTarget(db, 'lineup', 9);
    expect(target).toMatchObject({ kind: 'planning', postId: 41 });
  });

  it('a bound hub lineup keeps its hub thread', async () => {
    mocked.lineup.mockResolvedValue(lineup(false));
    const target = await resolveClosingTarget(db, 'lineup', 9);
    expect(target).toEqual({ kind: 'hub', threadId: 6 });
  });

  it('an unbound hub subject with no registry post has no target', async () => {
    mocked.poll.mockResolvedValue(poll(true));
    mocked.post.mockResolvedValue(null);
    expect(await resolveClosingTarget(db, 'poll', 7)).toBeNull();
  });

  it('a private poll on an unbound hub has no target', async () => {
    mocked.poll.mockResolvedValue(poll(true, 'private'));
    expect(await resolveClosingTarget(db, 'poll', 7)).toBeNull();
  });

  it('a vanished subject keeps its hub thread (S8 behaviour)', async () => {
    mocked.poll.mockResolvedValue(null);
    const target = await resolveClosingTarget(db, 'poll', 7);
    expect(target).toEqual({ kind: 'hub', threadId: 5 });
  });
});
