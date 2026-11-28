/**
 * createManyIsolatedNotifications (ROK-2380 review M1): one INSERT per chunk
 * on the happy path; a failed chunk retries per recipient so only the bad
 * recipient is lost; chunks of 500 stay under the bind-param cap.
 */
import * as Sentry from '@sentry/nestjs';
import {
  createManyIsolatedNotifications,
  ISOLATED_BATCH_CHUNK_SIZE,
  type IsolatedBatchDeps,
} from './notification-batch-isolated.helpers';
import type {
  CreateNotificationInput,
  NotificationDto,
} from './notification.types';

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

const input = (userId: number): CreateNotificationInput => ({
  userId,
  type: 'event_cancelled',
  title: 'Event Cancelled',
  message: 'gone',
});

const dto = (userId: number): NotificationDto => ({
  id: `n-${userId}`,
  userId,
  type: 'event_cancelled',
  title: 'Event Cancelled',
  message: 'gone',
  createdAt: '2026-11-28T00:00:00.000Z',
});

const BAD_USER = 2;

function makeDeps(batchFails: boolean) {
  const createMany = jest.fn((inputs: CreateNotificationInput[]) =>
    batchFails
      ? Promise.reject(new Error('FK violation'))
      : Promise.resolve(inputs.map((i) => dto(i.userId))),
  );
  const create = jest.fn(
    (i: CreateNotificationInput): Promise<NotificationDto | null> =>
      i.userId === BAD_USER
        ? Promise.reject(new Error('FK violation'))
        : Promise.resolve(dto(i.userId)),
  );
  const logger = { warn: jest.fn(), error: jest.fn() };
  const deps: IsolatedBatchDeps = { logger, svc: { createMany, create } };
  return { deps, createMany, create, logger };
}

const users = (n: number) => Array.from({ length: n }, (_, k) => k + 100);

beforeEach(() => jest.clearAllMocks());

describe('createManyIsolatedNotifications — happy path', () => {
  it('writes every recipient in one createMany and never calls create', async () => {
    const { deps, createMany, create } = makeDeps(false);
    const rows = await createManyIsolatedNotifications(
      deps,
      [1, 2, 3].map(input),
    );
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(rows.map((r) => r.userId)).toEqual([1, 2, 3]);
  });

  it('does nothing for an empty list', async () => {
    const { deps, createMany } = makeDeps(false);
    await expect(createManyIsolatedNotifications(deps, [])).resolves.toEqual(
      [],
    );
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe('createManyIsolatedNotifications — failed batch', () => {
  it('retries per recipient and loses only the bad recipient', async () => {
    const { deps, create, logger } = makeDeps(true);
    const rows = await createManyIsolatedNotifications(
      deps,
      [1, BAD_USER, 3].map(input),
    );
    expect(create).toHaveBeenCalledTimes(3);
    expect(rows.map((r) => r.userId)).toEqual([1, 3]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('retrying per recipient'),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining(`users=${BAD_USER}`),
    );
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('treats an opted-out recipient (create → null) as skipped, not failed', async () => {
    const { deps, create } = makeDeps(true);
    create.mockResolvedValue(null);
    await expect(
      createManyIsolatedNotifications(deps, [1, 3].map(input)),
    ).resolves.toEqual([]);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('rejects only when every recipient failed', async () => {
    const { deps } = makeDeps(true);
    await expect(
      createManyIsolatedNotifications(deps, [input(BAD_USER)]),
    ).rejects.toThrow('FK violation');
  });
});

describe('createManyIsolatedNotifications — chunking', () => {
  it(`splits more than ${ISOLATED_BATCH_CHUNK_SIZE} recipients into chunks of ${ISOLATED_BATCH_CHUNK_SIZE}`, async () => {
    const { deps, createMany } = makeDeps(false);
    const rows = await createManyIsolatedNotifications(
      deps,
      users(1001).map(input),
    );
    expect(createMany.mock.calls.map(([chunk]) => chunk.length)).toEqual([
      500, 500, 1,
    ]);
    expect(rows).toHaveLength(1001);
  });

  it('keeps writing later chunks after one chunk falls back', async () => {
    const { deps, createMany, create } = makeDeps(false);
    createMany.mockRejectedValueOnce(new Error('FK violation'));
    const inputs = [
      input(BAD_USER),
      ...users(ISOLATED_BATCH_CHUNK_SIZE).map(input),
    ];
    const rows = await createManyIsolatedNotifications(deps, inputs);
    expect(createMany).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledTimes(ISOLATED_BATCH_CHUNK_SIZE);
    expect(rows).toHaveLength(ISOLATED_BATCH_CHUNK_SIZE);
    expect(rows.some((r) => r.userId === BAD_USER)).toBe(false);
  });
});
