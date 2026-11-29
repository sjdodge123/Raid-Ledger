/**
 * ROK-2380 review M1 — `createManyIsolated` against a real Postgres.
 *
 * A recipient whose user row is gone (deleted between the recipient read and
 * the insert) makes the batch's prefs backfill violate the users FK. Every
 * other recipient must still get its notice row AND its Discord dispatch; only
 * the missing user is lost. The happy path stays one batch (`dispatchMany`).
 *
 * Discord dispatch is stubbed on the real app singleton (no DMs sent).
 */
import { eq, inArray, max } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import * as schema from '../drizzle/schema';
import { DiscordNotificationService } from './discord-notification.service';
import {
  NotificationService,
  type CreateNotificationInput,
} from './notification.service';

let testApp: TestApp;
let service: NotificationService;
let dispatch: jest.SpiedFunction<DiscordNotificationService['dispatch']>;
let dispatchMany: jest.SpiedFunction<
  DiscordNotificationService['dispatchMany']
>;

async function insertUser(tag: string): Promise<number> {
  const [u] = nonEmpty(
    await testApp.db
      .insert(schema.users)
      .values({ discordId: `isolated-${tag}`, username: `isolated-${tag}` })
      .returning({ id: schema.users.id }),
    'user',
  );
  return u.id;
}

/** An id no user row holds (simulates a user deleted mid-fan-out). */
async function missingUserId(): Promise<number> {
  const [row] = await testApp.db
    .select({ top: max(schema.users.id) })
    .from(schema.users);
  return (row?.top ?? 0) + 10_000;
}

const notice = (userId: number): CreateNotificationInput => ({
  userId,
  type: 'event_cancelled',
  title: 'Event Cancelled',
  message: '"Raid night" has been cancelled.',
  payload: { eventId: 1, reason: null },
});

async function noticeUserIds(userIds: number[]): Promise<number[]> {
  const rows = await testApp.db
    .select({ userId: schema.notifications.userId })
    .from(schema.notifications)
    .where(inArray(schema.notifications.userId, userIds));
  return rows.map((r) => r.userId).sort((a, b) => a - b);
}

beforeAll(async () => {
  testApp = await getTestApp();
  service = testApp.app.get(NotificationService);
});

beforeEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
  const discord = testApp.app.get(DiscordNotificationService);
  dispatch = jest.spyOn(discord, 'dispatch').mockResolvedValue(false);
  dispatchMany = jest.spyOn(discord, 'dispatchMany').mockResolvedValue(0);
});

afterEach(() => jest.restoreAllMocks());

// No afterAll truncate: the shared integration setup closes the pool.

describe('NotificationService.createManyIsolated (ROK-2380)', () => {
  it('stores every other recipient, with its dispatch, when one recipient row fails', async () => {
    const a = await insertUser('a');
    const b = await insertUser('b');
    const ghost = await missingUserId();

    const rows = await service.createManyIsolated([a, ghost, b].map(notice));

    expect(rows.map((r) => r.userId).sort((x, y) => x - y)).toEqual([a, b]);
    expect(await noticeUserIds([a, ghost, b])).toEqual([a, b]);
    const dispatched = dispatch.mock.calls.map(([job]) => job.userId);
    expect(dispatched.sort((x, y) => x - y)).toEqual([a, b]);
    expect(dispatchMany).not.toHaveBeenCalled();
  });

  it('rejects when every recipient fails, storing nothing', async () => {
    const ghost = await missingUserId();
    await expect(service.createManyIsolated([notice(ghost)])).rejects.toThrow();
    const rows = await testApp.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, ghost));
    expect(rows).toEqual([]);
  });

  it('keeps one batch and one dispatchMany on the happy path', async () => {
    const a = await insertUser('ha');
    const b = await insertUser('hb');

    const rows = await service.createManyIsolated([a, b].map(notice));

    expect(rows).toHaveLength(2);
    expect(dispatch).not.toHaveBeenCalled();
    expect(dispatchMany).toHaveBeenCalledTimes(1);
    const jobs = nonEmpty(dispatchMany.mock.calls, 'dispatchMany call')[0][0];
    expect(jobs.map((j) => j.userId).sort((x, y) => x - y)).toEqual([a, b]);
  });
});
