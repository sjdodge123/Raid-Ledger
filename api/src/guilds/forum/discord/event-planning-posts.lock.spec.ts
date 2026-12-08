/**
 * ROK-2314 review MINOR-1 — the registry lock sweep re-arms an event's
 * signup flush once its post reopens (unit). The flush held its lines while
 * the post was shut for the reschedule poll.
 */
import type { EventForumStarterCards } from '../../../discord-bot/services/event-forum-starter.cards';
import type { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { EventPlanningPostsLockSweep } from './event-planning-posts.lock';
import { reopenedPostDueNow } from './event-planning-posts.lock.recheck';
import type { EventPlanningPostsService } from './event-planning-posts.service';
import type { EventPlanningSubjectPosts } from './event-planning-posts.subjects';
import type { HubForumDiscordEventLockGateway } from './hub-forum-discord-event-lock.gateway';
import type { HubForumDiscordSignupPingQueue } from './hub-forum-discord-signup-pings.queue';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

// ROK-2434: the reopen recheck reads the row again; not due unless a test says so.
jest.mock('./event-planning-posts.lock.recheck', () => ({
  reopenedPostDueNow: jest.fn(),
}));
const dueNow = jest.mocked(reopenedPostDueNow);
beforeEach(() => dueNow.mockReset().mockResolvedValue(false));

jest.mock('./event-planning-posts.queries', () => ({
  ...jest.requireActual<object>('./event-planning-posts.queries'),
  markPlanningPostDeleted: jest.fn().mockResolvedValue(undefined),
  setPlanningPostLocked: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../discord-bot/services/event-forum-starter.cards', () => ({
  ...jest.requireActual<object>(
    '../../../discord-bot/services/event-forum-starter.cards',
  ),
  deleteForumStarterRows: jest.fn().mockResolvedValue(undefined),
}));

const NOW = new Date('2026-11-24T12:00:00Z');

interface DueRow {
  postId: number;
  subjectKind: 'event' | 'poll' | 'lineup';
  subjectId: number;
  discordThreadId: string;
  /** Recorded locked ⇒ the sweep reopens it. */
  locked: boolean;
}

/** A db whose due-post select resolves `rows`. */
function fakeDb(rows: DueRow[]): ForumDiscordDb {
  const limit = jest.fn().mockResolvedValue(rows);
  const chain = {
    from: () => chain,
    where: () => chain,
    orderBy: () => ({ limit }),
  };
  return { select: () => chain } as unknown as ForumDiscordDb;
}

function setup(rows: DueRow[], db: ForumDiscordDb = fakeDb(rows)) {
  const gateway = { setReadOnly: jest.fn().mockResolvedValue('ok') };
  const client = { isConnected: () => true };
  const service = { syncEvent: jest.fn().mockResolvedValue(undefined) };
  const starters = { restore: jest.fn().mockResolvedValue(true) };
  const pings = { schedule: jest.fn().mockResolvedValue(true) };
  const subjects = { refreshPollCard: jest.fn().mockResolvedValue(undefined) };
  const sweep = new EventPlanningPostsLockSweep(
    db,
    gateway as unknown as HubForumDiscordEventLockGateway,
    client as unknown as DiscordBotClientService,
    service as unknown as EventPlanningPostsService,
    subjects as unknown as EventPlanningSubjectPosts,
    starters as unknown as EventForumStarterCards,
    pings as unknown as HubForumDiscordSignupPingQueue,
  );
  return { sweep, gateway, service, pings, subjects };
}

const due = (over: Partial<DueRow>): DueRow => ({
  postId: 1,
  subjectKind: 'event',
  subjectId: 42,
  discordThreadId: '9',
  locked: true,
  ...over,
});

describe('ROK-2314 MINOR-1: a reopened registry event post re-arms its flush', () => {
  it('an event reopen schedules the flush after the title refresh', async () => {
    const { sweep, service, pings } = setup([due({})]);
    expect(await sweep.sweepEvent(42, NOW)).toBe(1);
    expect(pings.schedule).toHaveBeenCalledWith(42);
    const refreshAt = service.syncEvent.mock.invocationCallOrder[0] ?? -1;
    const flushAt = pings.schedule.mock.invocationCallOrder[0] ?? -1;
    expect(refreshAt).toBeLessThan(flushAt);
  });

  it.each<[string, Partial<DueRow>]>([
    ['an event close', { locked: false }],
    ['a poll reopen', { subjectKind: 'poll' }],
    ['a lineup reopen', { subjectKind: 'lineup' }],
  ])('%s schedules no flush', async (_, over) => {
    const { sweep, gateway, pings } = setup([due(over)]);
    await sweep.sweepEvent(42, NOW);
    expect(gateway.setReadOnly).toHaveBeenCalledTimes(1);
    expect(pings.schedule).not.toHaveBeenCalled();
  });

  it('ROK-2419 F3: a poll reopen re-renders its card', async () => {
    const { sweep, gateway, subjects } = setup([due({ subjectKind: 'poll' })]);
    expect(await sweep.sweepEvent(42, NOW)).toBe(1);
    expect(gateway.setReadOnly).toHaveBeenCalledWith('9', false);
    expect(subjects.refreshPollCard).toHaveBeenCalledWith(42);
  });

  it.each<[string, Partial<DueRow>]>([
    ['a poll close', { subjectKind: 'poll', locked: false }],
    ['a lineup reopen', { subjectKind: 'lineup' }],
    ['an event reopen', {}],
  ])('ROK-2419 F3: %s re-renders no poll card', async (_, over) => {
    const { sweep, subjects } = setup([due(over)]);
    await sweep.sweepEvent(42, NOW);
    expect(subjects.refreshPollCard).not.toHaveBeenCalled();
  });

  it('ROK-2419 F3: a failing poll card refresh still counts the reopen', async () => {
    const { sweep, subjects } = setup([due({ subjectKind: 'poll' })]);
    subjects.refreshPollCard.mockRejectedValueOnce(new Error('redis down'));
    await expect(sweep.sweepEvent(42, NOW)).resolves.toBe(1);
    expect(subjects.refreshPollCard).toHaveBeenCalledWith(42);
  });

  it('a reopen Discord refused schedules no flush', async () => {
    const { sweep, gateway, pings } = setup([due({})]);
    gateway.setReadOnly.mockRejectedValueOnce(new Error('50013'));
    expect(await sweep.sweepEvent(42, NOW)).toBe(0);
    expect(pings.schedule).not.toHaveBeenCalled();
  });
});

/** A db whose single-row read (`reopenState`) resolves a locked, reopened poll post. */
function reopenDb(): ForumDiscordDb {
  const row = {
    id: 1,
    subjectKind: 'poll',
    subjectId: 42,
    discordThreadId: '9',
    closesAt: new Date(NOW.getTime() + 3_600_000),
    discordLockedAt: new Date(NOW.getTime() - 60_000),
    discordDeletedAt: null,
  };
  const where = () => Promise.resolve([row]);
  return {
    select: () => ({ from: () => ({ where }) }),
  } as unknown as ForumDiscordDb;
}

describe('ROK-2434 finding 2: a reopen that lands after a bind is relocked at once', () => {
  it('sweep: reopen ok then due ⇒ second setReadOnly(true), no reopen follow-ups', async () => {
    const { sweep, gateway, pings, service, subjects } = setup([due({})]);
    dueNow.mockResolvedValueOnce(true);
    expect(await sweep.sweepEvent(42, NOW)).toBe(1);
    expect(gateway.setReadOnly.mock.calls).toEqual([
      ['9', false],
      ['9', true],
    ]);
    expect(dueNow).toHaveBeenCalledWith(expect.anything(), 1);
    expect(service.syncEvent).not.toHaveBeenCalled();
    expect(pings.schedule).not.toHaveBeenCalled();
    expect(subjects.refreshPollCard).not.toHaveBeenCalled();
  });

  it('sweep: reopen ok and not due ⇒ one call, reopen follow-ups run', async () => {
    const { sweep, gateway, pings } = setup([due({})]);
    expect(await sweep.sweepEvent(42, NOW)).toBe(1);
    expect(gateway.setReadOnly).toHaveBeenCalledTimes(1);
    expect(pings.schedule).toHaveBeenCalledWith(42);
  });

  it('a close is never rechecked', async () => {
    const { sweep } = setup([due({ locked: false })]);
    await sweep.sweepEvent(42, NOW);
    expect(dueNow).not.toHaveBeenCalled();
  });

  it("reopenIfPending: reopen ok then due ⇒ relocked and returns 'closed'", async () => {
    const { sweep, gateway, subjects } = setup([], reopenDb());
    dueNow.mockResolvedValueOnce(true);
    await expect(sweep.reopenIfPending(1, NOW)).resolves.toBe('closed');
    expect(gateway.setReadOnly.mock.calls).toEqual([
      ['9', false],
      ['9', true],
    ]);
    expect(subjects.refreshPollCard).not.toHaveBeenCalled();
  });

  it("reopenIfPending: not due ⇒ 'open', one call", async () => {
    const { sweep, gateway } = setup([], reopenDb());
    await expect(sweep.reopenIfPending(1, NOW)).resolves.toBe('open');
    expect(gateway.setReadOnly).toHaveBeenCalledTimes(1);
  });
});
