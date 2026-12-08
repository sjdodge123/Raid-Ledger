/**
 * ROK-2419 (unit): `EventPlanningPostsService` treats a hub-tagged event
 * whose hub allows a planning post (no binding, visible) like a non-hub
 * one. Re-deriving keeps its post open (AC 9); once the hub is bound or
 * hidden the post is due now (Q1 / F1). F3: a post closed early comes back
 * (`closes_at` re-derived into the future) instead of a second row.
 */
import type { EventForumStarterCards } from '../../../discord-bot/services/event-forum-starter.cards';
import type { EventPlanningPostSelect } from '../../../drizzle/schema/event-planning-posts';
import type { SettingsService } from '../../../settings/settings.service';
import type { EventPlanningPostCreator } from './event-planning-posts.create';
import type { EventPlanningPostsGateway } from './event-planning-posts.discord';
import {
  findLivePlanningPost,
  findPlanningEvent,
  setPlanningPostClosesAt,
  type PlanningEventSource,
} from './event-planning-posts.queries';
import { setPlanningPostClosesAtIfOnPath } from './event-planning-posts.closes-at.guard';
import {
  EventPlanningPostsService,
  planningEventClosesAt,
} from './event-planning-posts.service';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./event-planning-posts.queries', () => ({
  ...jest.requireActual<object>('./event-planning-posts.queries'),
  findLivePlanningPost: jest.fn(),
  findPlanningEvent: jest.fn(),
  setPlanningPostClosesAt: jest.fn(),
}));
// ROK-2434: a future closes_at goes through the on-path guard (its own spec).
jest.mock('./event-planning-posts.closes-at.guard', () => ({
  ...jest.requireActual<object>('./event-planning-posts.closes-at.guard'),
  setPlanningPostClosesAtIfOnPath: jest.fn(() => Promise.resolve(true)),
}));

const HOUR = 3_600_000;

function post(over: Partial<EventPlanningPostSelect>): EventPlanningPostSelect {
  return {
    id: 1,
    subjectKind: 'event',
    subjectId: 7,
    forumId: 3,
    discordThreadId: '900',
    closesAt: null,
    discordLockedAt: null,
    discordDeletedAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...over,
  };
}

function hubEvent(hubAllowsPost: boolean): PlanningEventSource {
  const start = new Date(Date.now() + 24 * HOUR);
  return {
    title: 'Onyxia',
    start,
    end: new Date(start.getTime() + 3 * HOUR),
    guildId: 5,
    hubAllowsPost,
    isAdHoc: false,
    cancelledAt: null,
  };
}

function service(): {
  svc: EventPlanningPostsService;
  create: jest.Mock;
  renameThread: jest.Mock;
} {
  const create = jest.fn();
  const renameThread = jest.fn(() => Promise.resolve('ok'));
  const svc = new EventPlanningPostsService(
    {} as unknown as ForumDiscordDb,
    {
      getDefaultTimezone: jest.fn(() => Promise.resolve(null)),
    } as unknown as SettingsService,
    {
      isOnline: () => true,
      renameThread,
    } as unknown as EventPlanningPostsGateway,
    { create } as unknown as EventPlanningPostCreator,
    {} as unknown as EventForumStarterCards,
  );
  return { svc, create, renameThread };
}

afterEach(() => jest.clearAllMocks());

describe('ROK-2419 syncEvent of a hub-tagged event', () => {
  it('keeps an unbound hub event post open: closes_at = end + grace (AC 9)', async () => {
    const ev = hubEvent(true);
    jest.mocked(findLivePlanningPost).mockResolvedValue(post({}));
    jest.mocked(findPlanningEvent).mockResolvedValue(ev);
    await service().svc.syncEvent(7);
    expect(setPlanningPostClosesAtIfOnPath).toHaveBeenCalledWith(
      expect.anything(),
      1,
      planningEventClosesAt(ev),
      expect.any(Date),
    );
  });

  it('makes the post due now once the hub is bound or hidden (Q1 / F1)', async () => {
    jest.mocked(findLivePlanningPost).mockResolvedValue(post({}));
    jest.mocked(findPlanningEvent).mockResolvedValue(hubEvent(false));
    const { svc, renameThread } = service();
    const before = Date.now();
    await svc.syncEvent(7);
    const at = jest.mocked(setPlanningPostClosesAt).mock.calls[0]?.[2];
    expect(at?.getTime()).toBeGreaterThanOrEqual(before);
    expect(at?.getTime()).toBeLessThanOrEqual(Date.now());
    expect(renameThread).not.toHaveBeenCalled();
  });
});

describe('ROK-2419 F3 ensureEventPost back on the fallback', () => {
  it('re-derives a post closed early (same row, no create)', async () => {
    const ev = hubEvent(true);
    const closed = post({
      closesAt: new Date(Date.now() - HOUR),
      discordLockedAt: new Date(),
    });
    jest.mocked(findLivePlanningPost).mockResolvedValue(closed);
    jest.mocked(findPlanningEvent).mockResolvedValue(ev);
    const { svc, create } = service();
    const ref = await svc.ensureEventPost(7);
    expect(ref).toEqual({ postId: 1, forumId: 3, discordThreadId: '900' });
    expect(create).not.toHaveBeenCalled();
    expect(setPlanningPostClosesAtIfOnPath).toHaveBeenCalledWith(
      expect.anything(),
      1,
      planningEventClosesAt(ev),
      expect.any(Date),
    );
  });

  it('leaves an open live post alone (no re-derive per call)', async () => {
    jest
      .mocked(findLivePlanningPost)
      .mockResolvedValue(post({ closesAt: new Date(Date.now() + HOUR) }));
    await service().svc.ensureEventPost(7);
    expect(findPlanningEvent).not.toHaveBeenCalled();
  });
});
