/**
 * ROK-2418 — `renderMatch` (the ONE render path for the channel card AND the
 * hub forum starter) carries the linked event's cancel into the embed data,
 * read through the page's own `loadLinkedEvent` (ROK-2330).
 */
import {
  createDrizzleMock,
  type MockDb,
} from '../../common/testing/drizzle-mock';
import type { DiscordEmbedFactory } from '../../discord-bot/services/discord-embed.factory';
import type { SettingsService } from '../../settings/settings.service';
import { SchedulingPollForumCard } from './scheduling-poll-forum-card';
import {
  loadEmbedData,
  loadLockedInEvent,
} from './scheduling-poll-embed-data.helpers';
import { loadLinkedEvent } from './scheduling-poll-state.helpers';

jest.mock('./scheduling-poll-state.helpers', () => ({
  loadLinkedEvent: jest.fn(),
}));
jest.mock('./scheduling-query.helpers', () => ({
  findScheduleSlots: jest.fn().mockResolvedValue([]),
  findScheduleVotes: jest.fn().mockResolvedValue([]),
}));
jest.mock('./scheduling-poll-embed-data.helpers', () => ({
  ...jest.requireActual<object>('./scheduling-poll-embed-data.helpers'),
  loadLineupLifecycle: jest.fn().mockResolvedValue(undefined),
  loadEmbedData: jest.fn().mockResolvedValue({ matchId: 10 }),
}));

const START = '2026-04-12T18:00:00.000Z';
const linkedEvent = jest.mocked(loadLinkedEvent);
const embedData = jest.mocked(loadEmbedData);

function card(): SchedulingPollForumCard {
  const db: MockDb = createDrizzleMock();
  const factory = {
    buildSchedulingPollEmbed: jest.fn(() => ({ embed: 'EMBED' })),
  } as unknown as DiscordEmbedFactory;
  const settings = {
    getClientUrl: jest.fn().mockResolvedValue('http://localhost:5173'),
    getBranding: jest.fn().mockResolvedValue({ communityName: 'Guild' }),
    getDefaultTimezone: jest.fn().mockResolvedValue('UTC'),
  } as unknown as SettingsService;
  return new SchedulingPollForumCard(db as never, factory, settings);
}

const MATCH = {
  id: 10,
  lineupId: 1,
  gameId: 7,
  status: 'scheduled',
  linkedEventId: 42,
  cancellationReason: null,
} as unknown as Parameters<SchedulingPollForumCard['renderMatch']>[0];

beforeEach(() => jest.clearAllMocks());

describe('loadLockedInEvent (ROK-2418)', () => {
  it('reports a cancelled linked event with its start time', async () => {
    linkedEvent.mockResolvedValueOnce({
      startTime: START,
      cancelledAt: new Date('2026-04-11T00:00:00Z'),
    });
    await expect(
      loadLockedInEvent({} as never, 42, 'locked_in'),
    ).resolves.toEqual({ lockedInTime: START, linkedEventCancelled: true });
  });

  it('reports a live linked event as not cancelled', async () => {
    linkedEvent.mockResolvedValueOnce({ startTime: START, cancelledAt: null });
    await expect(
      loadLockedInEvent({} as never, 42, 'locked_in'),
    ).resolves.toEqual({ lockedInTime: START, linkedEventCancelled: false });
  });

  it('reads nothing unless the poll is locked in and linked', async () => {
    await expect(loadLockedInEvent({} as never, 42, 'open')).resolves.toEqual({
      lockedInTime: null,
      linkedEventCancelled: false,
    });
    expect(linkedEvent).not.toHaveBeenCalled();
  });
});

describe('SchedulingPollForumCard.renderMatch (ROK-2418 AC4)', () => {
  it('passes the cancelled flag for a locked-in poll', async () => {
    linkedEvent.mockResolvedValueOnce({
      startTime: START,
      cancelledAt: new Date('2026-04-11T00:00:00Z'),
    });
    await card().renderMatch(MATCH);
    expect(embedData).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        status: 'locked_in',
        lockedInTime: START,
        linkedEventCancelled: true,
      }),
    );
  });

  it('passes false while the linked event is live', async () => {
    linkedEvent.mockResolvedValueOnce({ startTime: START, cancelledAt: null });
    await card().renderMatch(MATCH);
    expect(embedData).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ linkedEventCancelled: false }),
    );
  });
});
