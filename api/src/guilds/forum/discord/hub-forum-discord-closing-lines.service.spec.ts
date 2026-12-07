import { Logger } from '@nestjs/common';
import { DiscordAPIError } from 'discord.js';
import type Redis from 'ioredis';
import type { SettingsService } from '../../../settings/settings.service';
import { findLiveLineupThread } from '../subject-discussion/lineup-discussion.queries';
import {
  findLivePollThread,
  findPollForSync,
} from '../subject-discussion/poll-discussion.queries';
import {
  findLivePlanningPost,
  markPlanningPostDeleted,
} from './event-planning-posts.queries';
import {
  closingGenKey,
  closingOnceKey,
  HubForumDiscordClosingLines,
  planningClosingOnceKey,
} from './hub-forum-discord-closing-lines.service';
import { CLOSING_GEN_TTL_SECONDS } from './hub-forum-discord-closing-lines.target';
import {
  findThreadLink,
  isCurrentBindingLink,
  markDeleted,
} from './hub-forum-discord-links.queries';
import type { HubForumDiscordOutboundGateway } from './hub-forum-discord-outbound.discord';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./hub-forum-discord-links.queries', () => ({
  ...jest.requireActual('./hub-forum-discord-links.queries'),
  findThreadLink: jest.fn(),
  isCurrentBindingLink: jest.fn(),
  markDeleted: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../subject-discussion/poll-discussion.queries', () => ({
  findLivePollThread: jest.fn(),
  findPollForSync: jest.fn(),
}));
jest.mock('../subject-discussion/lineup-discussion.queries', () => ({
  findLiveLineupThread: jest.fn(),
  findLineupForSync: jest.fn(),
}));
jest.mock('./event-planning-posts.queries', () => ({
  findLivePlanningPost: jest.fn(),
  markPlanningPostDeleted: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../settings/settings-bot.helpers', () => ({
  getClientUrl: jest.fn().mockResolvedValue('https://rl.example'),
}));

const findLink = jest.mocked(findThreadLink);
const currentBinding = jest.mocked(isCurrentBindingLink);
const findPoll = jest.mocked(findLivePollThread);
const findLineup = jest.mocked(findLiveLineupThread);
const findPlanning = jest.mocked(findLivePlanningPost);
const markLinkDeleted = jest.mocked(markDeleted);
const markPlanningDeleted = jest.mocked(markPlanningPostDeleted);

function sentLink(over: Record<string, unknown> = {}) {
  return {
    id: 60,
    discordThreadId: 'd-thread',
    discordMessageId: '111',
    discordDeletedAt: null,
    discordLockedAt: null,
    ...over,
  };
}

function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    set: jest.fn((key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(key)) return Promise.resolve(null);
      store.set(key, value);
      return Promise.resolve('OK');
    }),
    del: jest.fn((...keys: string[]) =>
      Promise.resolve(keys.filter((k) => store.delete(k)).length),
    ),
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    expire: jest.fn(() => Promise.resolve(1)),
    incr: jest.fn((key: string) => {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return Promise.resolve(next);
    }),
  };
}

/** A drizzle stand-in whose every select chain resolves to no rows. */
function emptyDb(): object {
  const rows = Promise.resolve([]);
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin', 'where']) q[m] = () => q;
  q.limit = () => rows;
  q.orderBy = () => rows;
  return q;
}

/** A promise the test resolves by hand, to park a handler mid-flight. */
function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function build(online = true, db: object = {}) {
  const gateway = {
    isOnline: jest.fn().mockReturnValue(online),
    mention: jest.fn().mockResolvedValue('closing-msg'),
  };
  const redis = fakeRedis();
  const svc = new HubForumDiscordClosingLines(
    db as unknown as ForumDiscordDb,
    gateway as unknown as HubForumDiscordOutboundGateway,
    redis as unknown as Redis,
    {} as unknown as SettingsService,
  );
  return { svc, gateway, redis };
}

beforeEach(() => {
  jest.clearAllMocks();
  currentBinding.mockResolvedValue(true);
  findPlanning.mockResolvedValue(null);
});

describe('postClosingLine (ROK-2272 S8)', () => {
  it.each([
    ['no link', null, 'no-post'],
    ['an unsent link', sentLink({ discordMessageId: 'rl:t:5' }), 'no-post'],
    [
      'a deleted post',
      sentLink({ discordDeletedAt: new Date() }),
      'closed-post',
    ],
    ['a locked post', sentLink({ discordLockedAt: new Date() }), 'closed-post'],
  ])('skips %s', async (_label, link, outcome) => {
    const { svc, gateway, redis } = build();
    findLink.mockResolvedValue(link as never);
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe(outcome);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('D9: skips a post from a previous binding without claiming the key', async () => {
    const { svc, gateway, redis } = build();
    const link = sentLink();
    findLink.mockResolvedValue(link as never);
    currentBinding.mockResolvedValue(false);
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe('no-post');
    expect(currentBinding).toHaveBeenCalledWith(expect.anything(), link);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('skips when the bot is offline, without claiming the key', async () => {
    const { svc, gateway, redis } = build(false);
    findLink.mockResolvedValue(sentLink() as never);
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe('offline');
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(redis.store.size).toBe(0);
  });

  it('posts once per onceKey, with no mentions allowed', async () => {
    const { svc, gateway } = build();
    findLink.mockResolvedValue(sentLink() as never);
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe('posted');
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe('already');
    await expect(svc.postClosingLine(5, 'other', 'k2')).resolves.toBe('posted');
    expect(gateway.mention.mock.calls).toEqual([
      ['d-thread', 'bye', []],
      ['d-thread', 'other', []],
    ]);
  });

  it('a failed send releases the key and warns once, naming thread and line', async () => {
    const { svc, gateway, redis } = build();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    findLink.mockResolvedValue(sentLink() as never);
    gateway.mention.mockRejectedValueOnce(new Error('discord down'));
    await expect(svc.postClosingLine(5, 'bye', 'cancelled')).resolves.toBe(
      'send-failed',
    );
    expect(redis.store.has(closingOnceKey(5, 'cancelled'))).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    const [msg] = warn.mock.calls[0] ?? [];
    expect(msg).toEqual(expect.stringContaining('thread #5'));
    expect(msg).toEqual(expect.stringContaining('cancelled'));
    expect(msg).toEqual(expect.stringContaining('discord down'));
    await expect(svc.postClosingLine(5, 'bye', 'cancelled')).resolves.toBe(
      'posted',
    );
    warn.mockRestore();
  });
});

describe('subject entry points (ROK-2272 S8)', () => {
  const thread = {
    id: 8,
    guildId: 3,
    title: 't',
    body: 'b',
    writeClosesAt: null,
  };

  it('cancel posts the reason line once', async () => {
    const { svc, gateway } = build();
    findPoll.mockResolvedValue(thread);
    findLink.mockResolvedValue(sentLink() as never);
    await svc.pollCancelled(4, 'Nobody free');
    await svc.pollCancelled(4, 'Nobody free');
    expect(gateway.mention.mock.calls).toEqual([
      ['d-thread', 'Poll cancelled — Nobody free', []],
    ]);
  });

  it('cancel → reopen → cancel posts two lines', async () => {
    const { svc, gateway } = build();
    findPoll.mockResolvedValue(thread);
    findLink.mockResolvedValue(sentLink() as never);
    await svc.pollCancelled(4, null);
    await svc.pollReopened(4);
    await svc.pollCancelled(4, 'Again');
    expect(gateway.mention.mock.calls).toEqual([
      ['d-thread', 'Poll cancelled', []],
      ['d-thread', 'Poll cancelled — Again', []],
    ]);
  });

  it('a lineup reopen bumps its generation; no once-key is touched', async () => {
    const { svc, redis } = build();
    findLineup.mockResolvedValue(thread);
    for (const k of ['decided', 'aborted', 'locked-in:9']) {
      redis.store.set(closingOnceKey(8, k), '1');
    }
    await svc.lineupReopened(2);
    await svc.lineupReopened(2);
    expect(redis.store.get(closingGenKey('lineup', 2))).toBe('2');
    expect(redis.del).not.toHaveBeenCalled();
    expect(redis.store.size).toBe(4);
  });

  it('a reopen bumps the generation even with no live thread', async () => {
    const { svc, redis } = build();
    findPoll.mockResolvedValue(null);
    await svc.pollReopened(4);
    expect(findPoll).not.toHaveBeenCalled();
    expect(redis.store.get(closingGenKey('poll', 4))).toBe('1');
    expect(redis.expire).toHaveBeenCalledWith(
      closingGenKey('poll', 4),
      CLOSING_GEN_TTL_SECONDS,
    );
  });

  it('an end refreshes a live generation TTL and leaves generation 0 alone', async () => {
    const { svc, redis } = build();
    findPoll.mockResolvedValue(null);
    await svc.pollCancelled(4, null);
    expect(redis.expire).not.toHaveBeenCalled();
    redis.store.set(closingGenKey('poll', 4), '1');
    await svc.pollCancelled(4, null);
    expect(redis.expire).toHaveBeenCalledWith(
      closingGenKey('poll', 4),
      CLOSING_GEN_TTL_SECONDS,
    );
  });

  it('generation 0 keeps the bare key; a reopened poll claims cancelled#g1', async () => {
    const { svc, redis } = build();
    findPoll.mockResolvedValue(thread);
    findLink.mockResolvedValue(sentLink() as never);
    await svc.pollCancelled(4, null);
    await svc.pollReopened(4);
    await svc.pollCancelled(4, null);
    expect(redis.store.has(closingOnceKey(8, 'cancelled'))).toBe(true);
    expect(redis.store.has(closingOnceKey(8, 'cancelled#g1'))).toBe(true);
  });

  it('L4491: a reopen that lands while a cancel is still resolving its target lets the next cancel post', async () => {
    const { svc, gateway } = build();
    const parked = deferred<typeof thread>();
    findPoll.mockReturnValueOnce(parked.promise).mockResolvedValue(thread);
    findLink.mockResolvedValue(sentLink() as never);
    const first = svc.pollCancelled(4, null);
    await svc.pollReopened(4);
    parked.resolve(thread);
    await first;
    await svc.pollCancelled(4, 'Again');
    expect(gateway.mention.mock.calls).toEqual([
      ['d-thread', 'Poll cancelled', []],
      ['d-thread', 'Poll cancelled — Again', []],
    ]);
  });

  it('L4491: a lineup reopen racing a decide lets the next end post', async () => {
    const { svc, gateway } = build(true, emptyDb());
    const parked = deferred<typeof thread>();
    findLineup.mockReturnValueOnce(parked.promise).mockResolvedValue(thread);
    findLink.mockResolvedValue(sentLink() as never);
    const first = svc.lineupDecided(2);
    await svc.lineupReopened(2);
    parked.resolve(thread);
    await first;
    await svc.lineupDecided(2);
    expect(gateway.mention).toHaveBeenCalledTimes(2);
  });

  it('ROK-2295 m-3: an unreadable event falls back to the poll subject (game), never the storage title', async () => {
    const noEvent = {
      select: () => noEvent,
      from: () => noEvent,
      where: () => noEvent,
      limit: () => Promise.resolve([]),
    };
    const { svc, gateway } = build(true, noEvent);
    findPoll.mockResolvedValue(thread);
    findLink.mockResolvedValue(sentLink() as never);
    const poll = {
      guildId: 3,
      gameName: 'Valheim',
      linkedEventId: null,
      linkedEventTitle: null,
      followupOfEventTitle: null,
      lineupTitle: 'Standalone Scheduling Poll',
    } as never;
    // ROK-2419 AC6: the target reads the poll's hub fact first (an unreadable
    // hub keeps its thread), then the line text reads the poll again.
    jest
      .mocked(findPollForSync)
      .mockResolvedValueOnce(poll)
      .mockResolvedValueOnce(poll);
    await svc.pollLockedIn(4, 99);
    const [call] = gateway.mention.mock.calls;
    expect(call?.[1]).toContain('Valheim');
    expect(call?.[1]).not.toContain('Standalone Scheduling Poll');
  });

  it('an eventless lock-in posts nothing and reads nothing', async () => {
    const { svc, gateway } = build();
    await svc.pollLockedIn(4, null);
    expect(findPoll).not.toHaveBeenCalled();
    expect(gateway.mention).not.toHaveBeenCalled();
  });
});

describe('registry planning posts (ROK-2272 S10)', () => {
  function planningRow(over: Record<string, unknown> = {}) {
    return {
      id: 41,
      subjectKind: 'poll',
      subjectId: 4,
      forumId: 1,
      discordThreadId: 'p-thread',
      closesAt: null,
      discordLockedAt: null,
      discordDeletedAt: null,
      ...over,
    };
  }

  beforeEach(() => {
    findPoll.mockResolvedValue(null);
    findLineup.mockResolvedValue(null);
  });

  it('a non-hub poll cancel posts the line once into its planning post', async () => {
    const { svc, gateway, redis } = build();
    findPlanning.mockResolvedValue(planningRow() as never);
    await svc.pollCancelled(4, 'Nobody free');
    await svc.pollCancelled(4, 'Nobody free');
    expect(findPlanning).toHaveBeenCalledWith(expect.anything(), 'poll', 4);
    expect(gateway.mention.mock.calls).toEqual([
      ['p-thread', 'Poll cancelled — Nobody free', []],
    ]);
    expect([...redis.store.keys()]).toEqual([
      'hfd:closing:planning:41:cancelled',
    ]);
    expect(findLink).not.toHaveBeenCalled();
  });

  it('a non-hub lineup abort posts into the lineup planning post', async () => {
    const { svc, gateway } = build();
    findPlanning.mockResolvedValue(
      planningRow({ subjectKind: 'lineup' }) as never,
    );
    await svc.lineupAborted(2);
    expect(findPlanning).toHaveBeenCalledWith(expect.anything(), 'lineup', 2);
    expect(gateway.mention.mock.calls).toEqual([
      ['p-thread', 'Lineup aborted', []],
    ]);
  });

  it('a locked planning post gets no line and claims no key', async () => {
    const { svc, gateway, redis } = build();
    findPlanning.mockResolvedValue(
      planningRow({ discordLockedAt: new Date() }) as never,
    );
    await svc.pollCancelled(4, null);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('no hub thread and no planning row: no line, no key', async () => {
    const { svc, gateway, redis } = build();
    await svc.pollCancelled(4, null);
    await svc.lineupAborted(2);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('offline bot: no line and the key stays unclaimed', async () => {
    const { svc, gateway, redis } = build(false);
    findPlanning.mockResolvedValue(planningRow() as never);
    await svc.pollCancelled(4, null);
    expect(gateway.mention).not.toHaveBeenCalled();
    expect(redis.store.size).toBe(0);
  });

  it('a failed send releases the planning key and names the post', async () => {
    const { svc, gateway, redis } = build();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    findPlanning.mockResolvedValue(planningRow() as never);
    gateway.mention.mockRejectedValueOnce(new Error('discord down'));
    await svc.pollCancelled(4, null);
    expect(redis.store.has(planningClosingOnceKey(41, 'cancelled'))).toBe(
      false,
    );
    const [msg] = warn.mock.calls[0] ?? [];
    expect(msg).toEqual(expect.stringContaining('planning post #41'));
    warn.mockRestore();
  });

  it('a reopened non-hub lineup posts its next end into the planning post again', async () => {
    const { svc, gateway, redis } = build();
    findPlanning.mockResolvedValue(
      planningRow({ subjectKind: 'lineup' }) as never,
    );
    await svc.lineupAborted(2);
    await svc.lineupReopened(2);
    await svc.lineupAborted(2);
    expect(gateway.mention).toHaveBeenCalledTimes(2);
    expect([...redis.store.keys()].sort()).toEqual(
      [
        closingGenKey('lineup', 2),
        planningClosingOnceKey(41, 'aborted'),
        planningClosingOnceKey(41, 'aborted#g1'),
      ].sort(),
    );
  });

  it('a hub thread wins: the planning row is never read', async () => {
    const { svc, gateway } = build();
    findPoll.mockResolvedValue({
      id: 8,
      guildId: 3,
      title: 't',
      body: 'b',
      writeClosesAt: null,
    });
    findLink.mockResolvedValue(sentLink() as never);
    await svc.pollCancelled(4, null);
    expect(findPlanning).not.toHaveBeenCalled();
    expect(gateway.mention.mock.calls).toEqual([
      ['d-thread', 'Poll cancelled', []],
    ]);
  });
});

/** The error Discord returns when the thread/post was deleted. */
const unknownChannel = (): DiscordAPIError =>
  new DiscordAPIError(
    { code: 10003, message: 'Unknown Channel' },
    10003,
    404,
    'POST',
    '/x',
    {},
  );

describe('a send that finds the Discord post gone (TECH-DEBT L4487)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('a gone hub post marks its link deleted, releases the key, and the next line skips it', async () => {
    const { svc, gateway, redis } = build();
    findLink.mockResolvedValue(sentLink() as never);
    gateway.mention.mockRejectedValueOnce(unknownChannel());
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe(
      'send-failed',
    );
    expect(markLinkDeleted).toHaveBeenCalledWith(
      expect.anything(),
      60,
      expect.any(Date),
    );
    expect(markPlanningDeleted).not.toHaveBeenCalled();
    expect(redis.store.size).toBe(0);
    findLink.mockResolvedValue(
      sentLink({ discordDeletedAt: new Date() }) as never,
    );
    await expect(svc.postClosingLine(5, 'bye', 'k')).resolves.toBe(
      'closed-post',
    );
    expect(gateway.mention).toHaveBeenCalledTimes(1);
  });

  it('a gone planning post marks its row deleted', async () => {
    const { svc, gateway } = build();
    findPoll.mockResolvedValue(null);
    findPlanning.mockResolvedValue({
      id: 41,
      discordThreadId: 'p-thread',
      discordLockedAt: null,
      discordDeletedAt: null,
    } as never);
    gateway.mention.mockRejectedValueOnce(unknownChannel());
    await svc.pollCancelled(4, null);
    expect(markPlanningDeleted).toHaveBeenCalledWith(
      expect.anything(),
      41,
      expect.any(Date),
    );
    expect(markLinkDeleted).not.toHaveBeenCalled();
  });

  it('a non-gone failure marks nothing deleted', async () => {
    const { svc, gateway } = build();
    findLink.mockResolvedValue(sentLink() as never);
    gateway.mention.mockRejectedValueOnce(new Error('rate limited'));
    await svc.postClosingLine(5, 'bye', 'k');
    expect(markLinkDeleted).not.toHaveBeenCalled();
    expect(markPlanningDeleted).not.toHaveBeenCalled();
  });
});
