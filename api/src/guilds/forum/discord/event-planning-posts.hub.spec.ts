/**
 * ROK-2419 (unit): which hub subjects belong on the event-planning path. A
 * hub with no bound forum is handled like no hub (operator ruling
 * 2026-12-07); a hidden or archived hub never posts there (F1 / Q4).
 */
import type { EventPlanningPostSelect } from '../../../drizzle/schema/event-planning-posts';
import { findHubVisibility } from '../../hub-hidden.helpers';
import {
  hubAllowsPlanningPost,
  planningPostClosed,
} from './event-planning-posts.hub';
import { planningEventChanged } from './event-planning-posts.reconcile';
import type { PlanningEventSource } from './event-planning-posts.queries';
import { planningEventEligible } from './event-planning-posts.service';
import { findBinding, type ForumDiscordDb } from './hub-forum-discord.queries';

jest.mock('../../hub-hidden.helpers', () => ({
  ...jest.requireActual<object>('../../hub-hidden.helpers'),
  findHubVisibility: jest.fn(),
}));
jest.mock('./hub-forum-discord.queries', () => ({
  ...jest.requireActual<object>('./hub-forum-discord.queries'),
  findBinding: jest.fn(),
}));

const db = {} as unknown as ForumDiscordDb;
const NOW = new Date('2026-12-07T12:00:00Z');
const ACTIVE = { hiddenAt: null, status: 'active' };
const BINDING = { binding: {}, forum: {} } as unknown as Awaited<
  ReturnType<typeof findBinding>
>;

function ev(over: Partial<PlanningEventSource> = {}): PlanningEventSource {
  return {
    title: 'Onyxia',
    start: new Date(NOW.getTime() + 3_600_000),
    end: new Date(NOW.getTime() + 7_200_000),
    guildId: 5,
    hubAllowsPost: true,
    isAdHoc: false,
    cancelledAt: null,
    ...over,
  };
}

afterEach(() => jest.clearAllMocks());

describe('hubAllowsPlanningPost', () => {
  it('is true for no hub, without reading anything', async () => {
    await expect(hubAllowsPlanningPost(db, null)).resolves.toBe(true);
    expect(findHubVisibility).not.toHaveBeenCalled();
  });

  it('is true for an active, visible hub with no binding', async () => {
    jest.mocked(findHubVisibility).mockResolvedValue(ACTIVE);
    jest.mocked(findBinding).mockResolvedValue(null);
    await expect(hubAllowsPlanningPost(db, 5)).resolves.toBe(true);
  });

  it('is false once the hub is bound (the hub route wins, AC 3)', async () => {
    jest.mocked(findHubVisibility).mockResolvedValue(ACTIVE);
    jest.mocked(findBinding).mockResolvedValue(BINDING);
    await expect(hubAllowsPlanningPost(db, 5)).resolves.toBe(false);
  });

  it.each([
    ['hidden', { hiddenAt: NOW, status: 'active' }],
    ['archived', { hiddenAt: null, status: 'archived' }],
    ['proposed', { hiddenAt: null, status: 'proposed' }],
    ['missing', undefined],
  ])('is false for a %s hub (F1 / Q4)', async (_, row) => {
    jest.mocked(findHubVisibility).mockResolvedValue(row);
    jest.mocked(findBinding).mockResolvedValue(null);
    await expect(hubAllowsPlanningPost(db, 5)).resolves.toBe(false);
  });
});

describe('planningEventEligible / planningEventChanged (ROK-2419)', () => {
  it('accepts a hub-tagged event its hub allows; refuses one it does not', () => {
    expect(planningEventEligible(ev(), NOW)).toBe(true);
    expect(planningEventEligible(ev({ hubAllowsPost: false }), NOW)).toBe(
      false,
    );
  });

  it('counts a bind / hide of the hub during the create as a change', () => {
    expect(planningEventChanged(ev(), ev({ hubAllowsPost: false }))).toBe(true);
    expect(planningEventChanged(ev(), ev())).toBe(false);
  });
});

describe('planningPostClosed (F3)', () => {
  const post = (
    over: Partial<EventPlanningPostSelect>,
  ): EventPlanningPostSelect => ({
    id: 1,
    subjectKind: 'event',
    subjectId: 7,
    forumId: 3,
    discordThreadId: '900',
    closesAt: null,
    discordLockedAt: null,
    discordDeletedAt: null,
    createdAt: NOW,
    ...over,
  });

  it('is true when locked or due, false while open', () => {
    expect(planningPostClosed(post({ discordLockedAt: NOW }), NOW)).toBe(true);
    expect(planningPostClosed(post({ closesAt: NOW }), NOW)).toBe(true);
    const later = new Date(NOW.getTime() + 1);
    expect(planningPostClosed(post({ closesAt: later }), NOW)).toBe(false);
    expect(planningPostClosed(post({}), NOW)).toBe(false);
  });
});
