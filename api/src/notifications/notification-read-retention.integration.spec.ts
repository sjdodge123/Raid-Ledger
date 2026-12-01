/**
 * ROK-2391 (security scan finding 47) — the daily notification cleanup cron
 * purges READ notifications whose `read_at` is older than 90 days, in bounded
 * batches. Unread rows of any age and recently read rows are kept.
 */
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import * as schema from '../drizzle/schema';
import { NotificationService } from './notification.service';
import {
  READ_NOTIFICATION_PURGE_BATCH,
  READ_NOTIFICATION_RETENTION_DAYS,
} from './notification-retention.helpers';

const DAY_MS = 24 * 60 * 60 * 1000;

let testApp: TestApp;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

function row(title: string, readAt: Date | null, createdAt: Date) {
  return {
    userId: testApp.seed.adminUser.id,
    type: 'system' as const,
    title,
    message: title,
    readAt,
    createdAt,
  };
}

async function remainingTitles(): Promise<string[]> {
  const rows = await testApp.db
    .select({ title: schema.notifications.title })
    .from(schema.notifications);
  return rows.map((r) => r.title).sort();
}

async function runCleanupCron(): Promise<void> {
  await testApp.app.get(NotificationService).cleanupExpiredNotifications();
}

describe('ROK-2391 read-notification retention (integration)', () => {
  beforeAll(async () => {
    testApp = await getTestApp();
  });

  afterEach(async () => {
    testApp.seed = await truncateAllTables(testApp.db);
  });

  it('deletes old read rows, keeps old unread and recently read rows', async () => {
    const past = READ_NOTIFICATION_RETENTION_DAYS + 1;
    await testApp.db
      .insert(schema.notifications)
      .values([
        row('old-read', daysAgo(past), daysAgo(past + 10)),
        row('old-unread', null, daysAgo(400)),
        row('recent-read', daysAgo(30), daysAgo(200)),
        row(
          'boundary-read',
          daysAgo(READ_NOTIFICATION_RETENTION_DAYS - 1),
          daysAgo(200),
        ),
      ]);

    await runCleanupCron();

    expect(await remainingTitles()).toEqual([
      'boundary-read',
      'old-unread',
      'recent-read',
    ]);
  });

  it('purges more than one batch of old read rows in a single run', async () => {
    const total = READ_NOTIFICATION_PURGE_BATCH + 5;
    const readAt = daysAgo(READ_NOTIFICATION_RETENTION_DAYS + 5);
    const values = Array.from({ length: total }, (_v, i) =>
      row(`old-read-${i}`, readAt, readAt),
    );
    await testApp.db
      .insert(schema.notifications)
      .values([...values, row('keep-unread', null, readAt)]);

    await runCleanupCron();

    expect(await remainingTitles()).toEqual(['keep-unread']);
  });
});
