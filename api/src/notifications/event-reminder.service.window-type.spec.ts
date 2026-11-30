/**
 * ROK-2380 review m3: the reminder pass must hand its window to
 * `loadReminderContext`, or the already-reminded anti-join silently stops
 * applying (a perf-only regression nothing else would catch).
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { EventReminderService } from './event-reminder.service';
import {
  fetchCandidateEvents,
  loadReminderContext,
} from './event-reminder.helpers';
import type { NotificationService } from './notification.service';
import type { CronJobService } from '../cron-jobs/cron-job.service';
import type { SettingsService } from '../settings/settings.service';
import type { RoleGapAlertService } from './role-gap-alert.service';

jest.mock('./event-reminder.helpers', () => ({
  ...jest.requireActual<object>('./event-reminder.helpers'),
  fetchCandidateEvents: jest.fn(),
  loadReminderContext: jest.fn(),
}));

const candidates = jest.mocked(fetchCandidateEvents);
const loadContext = jest.mocked(loadReminderContext);
const db = {} as PostgresJsDatabase<typeof schema>;
const MIN = 60 * 1000;

function candidate(id: number, startsInMs: number, window: '15min' | '1hour') {
  const start = new Date(Date.now() + startsInMs);
  return {
    id,
    title: `Event ${id}`,
    duration: [start, new Date(start.getTime() + 60 * MIN)] as [Date, Date],
    gameId: null,
    creatorId: id + 1000,
    reminder15min: window === '15min',
    reminder1hour: window === '1hour',
    reminder24hour: false,
    cancelledAt: null,
  };
}

function makeService(): EventReminderService {
  return new EventReminderService(
    db,
    {} as NotificationService,
    {
      executeWithTracking: (_name: string, fn: () => Promise<unknown>) => fn(),
    } as unknown as CronJobService,
    {
      getDefaultTimezone: jest.fn().mockResolvedValue('UTC'),
    } as unknown as SettingsService,
    {
      checkRoleGaps: jest.fn().mockResolvedValue(undefined),
    } as unknown as RoleGapAlertService,
    null,
    null,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  loadContext.mockResolvedValue(null);
});

describe('EventReminderService passes the window to loadReminderContext (ROK-2380)', () => {
  it('passes 15min for an event in the 15-minute window', async () => {
    candidates.mockResolvedValue([candidate(42, 10 * MIN, '15min')]);
    await makeService().handleReminders();
    expect(loadContext).toHaveBeenCalledWith(db, [42], [1042], '15min');
  });

  it('passes 1hour for an event in the 1-hour window', async () => {
    candidates.mockResolvedValue([candidate(7, 45 * MIN, '1hour')]);
    await makeService().handleReminders();
    expect(loadContext).toHaveBeenCalledWith(db, [7], [1007], '1hour');
  });
});
