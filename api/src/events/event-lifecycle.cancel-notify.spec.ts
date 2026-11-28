/**
 * notifyCancellation fan-out (ROK-2380): one `createManyIsolated` batch carrying the
 * same rows the old per-recipient `create()` loop wrote.
 */
import { createMockEvent } from '../common/testing/factories';
import { notifyCancellation } from './event-lifecycle.helpers';
import type { NotificationService } from '../notifications/notification.service';

function mockNotifications(discordUrl: string | null) {
  return {
    create: jest.fn().mockResolvedValue(null),
    createManyIsolated: jest.fn().mockResolvedValue([]),
    getDiscordEmbedUrl: jest.fn().mockResolvedValue(discordUrl),
  };
}

const EVENT = createMockEvent({ id: 7, title: 'Raid night' });

function run(
  svc: ReturnType<typeof mockNotifications>,
  reason: string | undefined,
  users: number[],
) {
  return notifyCancellation(
    svc as unknown as NotificationService,
    7,
    EVENT as never,
    reason === undefined ? {} : { reason },
    users,
  );
}

describe('notifyCancellation (ROK-2380 batch)', () => {
  it('writes every recipient in one createManyIsolated, never create()', async () => {
    const svc = mockNotifications('https://discord.com/channels/1/2/3');
    await run(svc, 'Tank sick', [11, 12, 13]);
    expect(svc.create).not.toHaveBeenCalled();
    expect(svc.createManyIsolated).toHaveBeenCalledTimes(1);
    const notice = {
      type: 'event_cancelled',
      title: 'Event Cancelled',
      message: '"Raid night" has been cancelled. Reason: Tank sick',
      payload: {
        eventId: 7,
        reason: 'Tank sick',
        startTime: '2026-02-10T18:00:00.000Z',
        discordUrl: 'https://discord.com/channels/1/2/3',
      },
    };
    expect(svc.createManyIsolated).toHaveBeenCalledWith([
      { userId: 11, ...notice },
      { userId: 12, ...notice },
      { userId: 13, ...notice },
    ]);
  });

  it('omits discordUrl and the reason suffix when neither exists', async () => {
    const svc = mockNotifications(null);
    await run(svc, undefined, [11]);
    expect(svc.createManyIsolated).toHaveBeenCalledWith([
      {
        userId: 11,
        type: 'event_cancelled',
        title: 'Event Cancelled',
        message: '"Raid night" has been cancelled.',
        payload: {
          eventId: 7,
          reason: null,
          startTime: '2026-02-10T18:00:00.000Z',
        },
      },
    ]);
  });

  it('propagates an all-recipients failure (createManyIsolated rejects only then)', async () => {
    const svc = mockNotifications(null);
    svc.createManyIsolated.mockRejectedValue(new Error('insert failed'));
    await expect(run(svc, undefined, [11, 12])).rejects.toThrow(
      'insert failed',
    );
  });
});
