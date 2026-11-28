import { Test, TestingModule } from '@nestjs/testing';
import { RecruitmentReminderService } from './recruitment-reminder.service';
import { DrizzleAsyncProvider } from '../drizzle/drizzle.module';
import { NotificationService } from './notification.service';
import { NotificationDedupService } from './notification-dedup.service';
import { SettingsService } from '../settings/settings.service';
import { DiscordBotClientService } from '../discord-bot/discord-bot-client.service';
import { ChannelResolverService } from '../discord-bot/services/channel-resolver.service';
import { CronJobService } from '../cron-jobs/cron-job.service';

/**
 * Helper to build a minimal EligibleEvent-shaped row returned from db.execute
 * for the findEligibleEvents query.
 */
export function makeEventRow(
  overrides: Partial<{
    id: number;
    title: string;
    game_id: number;
    game_name: string;
    creator_id: number;
    start_time: string;
    max_attendees: number | null;
    signup_count: string;
    channel_id: string;
    guild_id: string;
    message_id: string;
    created_at: string;
    recurrence_group_id: string | null;
    notification_channel_override: string | null;
  }> = {},
) {
  return {
    id: 42,
    title: 'Mythic Raid Night',
    game_id: 7,
    game_name: 'World of Warcraft',
    creator_id: 1,
    start_time: new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(),
    max_attendees: 20,
    signup_count: '10',
    channel_id: 'channel-abc',
    guild_id: 'guild-xyz',
    message_id: 'msg-123',
    created_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    recurrence_group_id: null,
    notification_channel_override: null,
    ...overrides,
  };
}

export interface RecruitmentReminderTestMocks {
  mockDb: {
    execute: jest.Mock;
    update: jest.Mock;
    set: jest.Mock;
    where: jest.Mock;
  };
  mockDedupService: { checkAndMarkSent: jest.Mock };
  mockNotificationService: {
    createManyIsolated: jest.Mock<Promise<{ id: string }[]>, [NotifiedInput[]]>;
    resolveVoiceForEvent: jest.Mock;
  };
  mockSettingsService: {
    getDefaultTimezone: jest.Mock;
    getClientUrl: jest.Mock;
    getBranding: jest.Mock;
  };
  mockDiscordBotClient: { isConnected: jest.Mock; sendEmbed: jest.Mock };
  mockCronJobService: { executeWithTracking: jest.Mock };
  mockChannelResolver: { resolveChannelForEvent: jest.Mock };
}

/** One input of the recruitment fan-out's `createManyIsolated` batch. */
export interface NotifiedInput {
  userId: number;
  type: string;
  title: string;
  message: string;
  payload: Record<string, unknown>;
}

/** Every notice the service handed to `createManyIsolated`, across all calls. */
export function notifiedInputs(
  mocks: RecruitmentReminderTestMocks,
): NotifiedInput[] {
  return mocks.mockNotificationService.createManyIsolated.mock.calls.flatMap(
    ([inputs]) => inputs,
  );
}

export async function createRecruitmentReminderTestModule(): Promise<{
  service: RecruitmentReminderService;
  mocks: RecruitmentReminderTestMocks;
}> {
  const mocks: RecruitmentReminderTestMocks = {
    mockDb: {
      execute: jest.fn(),
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockResolvedValue(undefined),
    },
    mockDedupService: {
      checkAndMarkSent: jest.fn().mockResolvedValue(false),
    },
    mockNotificationService: {
      // ROK-2380: the fan-out is one createManyIsolated; every input gets a row.
      createManyIsolated: jest.fn((inputs: NotifiedInput[]) =>
        Promise.resolve(inputs.map((_, n) => ({ id: `notif-uuid-${n + 1}` }))),
      ),
      resolveVoiceForEvent: jest.fn().mockResolvedValue({}),
    },
    mockSettingsService: {
      getDefaultTimezone: jest.fn().mockResolvedValue('UTC'),
      getClientUrl: jest.fn().mockResolvedValue('http://localhost:5173'),
      getBranding: jest
        .fn()
        .mockResolvedValue({ communityName: 'Test Community' }),
    },
    mockDiscordBotClient: {
      isConnected: jest.fn().mockReturnValue(true),
      sendEmbed: jest.fn().mockResolvedValue({ id: 'bump-msg-001' }),
    },
    mockCronJobService: {
      executeWithTracking: jest.fn((_name: string, fn: () => Promise<void>) =>
        fn(),
      ),
    },
    // Default: resolver returns null so existing tests fall through to
    // `event.channelId`, preserving their prior assertions. Per-test
    // overrides can call mocks.mockChannelResolver.resolveChannelForEvent
    // .mockResolvedValueOnce('some-channel') to exercise the new wiring.
    mockChannelResolver: {
      resolveChannelForEvent: jest.fn().mockResolvedValue(null),
    },
  };

  const module: TestingModule = await Test.createTestingModule({
    providers: [
      RecruitmentReminderService,
      { provide: DrizzleAsyncProvider, useValue: mocks.mockDb },
      {
        provide: NotificationDedupService,
        useValue: mocks.mockDedupService,
      },
      { provide: NotificationService, useValue: mocks.mockNotificationService },
      { provide: SettingsService, useValue: mocks.mockSettingsService },
      {
        provide: DiscordBotClientService,
        useValue: mocks.mockDiscordBotClient,
      },
      { provide: CronJobService, useValue: mocks.mockCronJobService },
      { provide: ChannelResolverService, useValue: mocks.mockChannelResolver },
    ],
  }).compile();

  return {
    service: module.get<RecruitmentReminderService>(RecruitmentReminderService),
    mocks,
  };
}
