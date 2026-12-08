/**
 * ROK-2409 (unit): `syncEvent` renames an existing non-hub event post. An
 * auto-archived post makes Discord answer 50083; like the poll twin
 * (`retitlePoll`, ROK-2301) that rename is skipped quietly so the sync still
 * resolves. Any other Discord error still fails the sync.
 */
import { DiscordAPIError } from 'discord.js';
import type { EventForumStarterCards } from '../../../discord-bot/services/event-forum-starter.cards';
import type { EventPlanningPostSelect } from '../../../drizzle/schema/event-planning-posts';
import type { SettingsService } from '../../../settings/settings.service';
import type { EventPlanningPostCreator } from './event-planning-posts.create';
import type { EventPlanningPostsGateway } from './event-planning-posts.discord';
import {
  findLivePlanningPost,
  findPlanningEvent,
  markPlanningPostDeleted,
  setPlanningPostClosesAt,
} from './event-planning-posts.queries';
import { setPlanningPostClosesAtIfOnPath } from './event-planning-posts.closes-at.guard';
import { EventPlanningPostsService } from './event-planning-posts.service';
import type { ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('./event-planning-posts.queries', () => ({
  ...jest.requireActual<object>('./event-planning-posts.queries'),
  findLivePlanningPost: jest.fn(),
  findPlanningEvent: jest.fn(),
  markPlanningPostDeleted: jest.fn(),
  setPlanningPostClosesAt: jest.fn(),
}));
// ROK-2434: a future closes_at goes through the on-path guard (its own spec).
jest.mock('./event-planning-posts.closes-at.guard', () => ({
  ...jest.requireActual<object>('./event-planning-posts.closes-at.guard'),
  setPlanningPostClosesAtIfOnPath: jest.fn(() => Promise.resolve(true)),
}));

function discordError(code: number): DiscordAPIError {
  return new DiscordAPIError(
    { code, message: `code ${String(code)}` },
    code,
    400,
    'PATCH',
    '/channels/900',
    {},
  );
}

function post(): EventPlanningPostSelect {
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
  };
}

function setup(renameError: Error) {
  const renameThread = jest.fn(() => Promise.reject(renameError));
  const service = new EventPlanningPostsService(
    {} as unknown as ForumDiscordDb,
    {
      getDefaultTimezone: jest.fn(() => Promise.resolve(null)),
    } as unknown as SettingsService,
    {
      isOnline: () => true,
      renameThread,
    } as unknown as EventPlanningPostsGateway,
    {} as unknown as EventPlanningPostCreator,
    {} as unknown as EventForumStarterCards,
  );
  return { service, renameThread };
}

beforeEach(() => {
  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  jest.mocked(findLivePlanningPost).mockResolvedValue(post());
  jest.mocked(findPlanningEvent).mockResolvedValue({
    title: 'Thursday Raid',
    start,
    end: new Date(start.getTime() + 3 * 60 * 60 * 1000),
    guildId: null,
    hubAllowsPost: true,
    isAdHoc: false,
    cancelledAt: null,
  });
});

afterEach(() => {
  jest.clearAllMocks();
});

describe('ROK-2409 syncEvent retitle of an archived event post', () => {
  it('skips a 50083 (thread archived) rename and resolves', async () => {
    const { service, renameThread } = setup(discordError(50083));
    await expect(service.syncEvent(7)).resolves.toBeUndefined();
    expect(renameThread).toHaveBeenCalledTimes(1);
    expect(setPlanningPostClosesAtIfOnPath).toHaveBeenCalledTimes(1);
    expect(setPlanningPostClosesAt).not.toHaveBeenCalled();
    expect(markPlanningPostDeleted).not.toHaveBeenCalled();
  });

  it('still fails the sync on any other Discord error', async () => {
    const { service } = setup(discordError(50013));
    await expect(service.syncEvent(7)).rejects.toBeInstanceOf(DiscordAPIError);
    expect(markPlanningPostDeleted).not.toHaveBeenCalled();
  });
});
