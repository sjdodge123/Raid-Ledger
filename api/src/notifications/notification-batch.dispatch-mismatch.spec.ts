/**
 * ROK-2380 review m-r2-1: a RETURNING/VALUES length mismatch is detected
 * AFTER the INSERT committed. It must be logged + Sentry-reported, never
 * thrown — a throw would send `createManyIsolated` down the per-recipient
 * fallback and create every row of the chunk a second time (plus its DMs).
 */
import * as Sentry from '@sentry/nestjs';
import { Logger } from '@nestjs/common';
import { createManyNotifications } from './notification-batch.helpers';
import { createManyIsolatedNotifications } from './notification-batch-isolated.helpers';
import type { NotificationService } from './notification.service';
import type { DiscordNotificationService } from './discord-notification.service';
import type {
  CreateNotificationInput,
  NotificationDto,
} from './notification.types';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

type Db = ConstructorParameters<typeof NotificationService>[0];

const on = { inApp: true, push: false, discord: true };
const input = (userId: number): CreateNotificationInput => ({
  userId,
  type: 'new_event',
  title: 'New event',
  message: 'hi',
});

/** Db whose INSERT…RETURNING drops the LAST row (the broken invariant). */
function makeShortReturningDb(userIds: number[]) {
  const prefRows = userIds.map((userId) => ({
    userId,
    channelPrefs: { new_event: on },
  }));
  const values = jest.fn((v: Record<string, unknown>[]) => ({
    returning: jest.fn().mockResolvedValue(
      v.slice(0, -1).map((x, i) => ({
        id: `row-${i}`,
        readAt: null,
        createdAt: new Date('2026-11-28T00:00:00.000Z'),
        ...x,
      })),
    ),
  }));
  const where = jest.fn(() => Promise.resolve(prefRows));
  const db = {
    select: jest.fn(() => ({ from: jest.fn(() => ({ where })) })),
    insert: jest.fn(() => ({ values, onConflictDoNothing: jest.fn() })),
  };
  return { db: db as unknown as Db, values };
}

function setup() {
  const { db, values } = makeShortReturningDb([1, 2, 3]);
  const logger = new Logger('test');
  const loggerError = jest.spyOn(logger, 'error').mockImplementation();
  const discord = { dispatchMany: jest.fn().mockResolvedValue(2) };
  const createMany = (inputs: CreateNotificationInput[]) =>
    createManyNotifications(
      db,
      logger,
      discord as unknown as DiscordNotificationService,
      inputs,
    );
  return { values, loggerError, discord, createMany };
}

beforeEach(() => jest.clearAllMocks());

describe('createManyNotifications — post-insert length mismatch', () => {
  it('resolves, reports it, and DMs only the rows it can match by user', async () => {
    const { loggerError, discord, createMany } = setup();
    const rows = await createMany([1, 2, 3].map(input));
    expect(rows.map((r) => r.userId)).toEqual([1, 2]);
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('length mismatch (3 vs 2)'),
    );
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(discord.dispatchMany).toHaveBeenCalledWith([
      expect.objectContaining({ notificationId: 'row-0', userId: 1 }),
      expect.objectContaining({ notificationId: 'row-1', userId: 2 }),
    ]);
  });

  it('does not make createManyIsolated re-create the chunk', async () => {
    const { values, createMany } = setup();
    const create = jest.fn((): Promise<NotificationDto | null> =>
      Promise.resolve(null),
    );
    const deps = {
      logger: { warn: jest.fn(), error: jest.fn() },
      svc: { createMany, create },
    };
    await createManyIsolatedNotifications(deps, [1, 2, 3].map(input));
    expect(values).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(deps.logger.warn).not.toHaveBeenCalled();
  });
});
