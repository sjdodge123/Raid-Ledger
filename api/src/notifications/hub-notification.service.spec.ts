import { HubNotificationService } from './hub-notification.service';
import * as queries from './hub-notification.queries';
import { findAbsentUserIds } from './game-affinity-recipients.helpers';
import type { HubKindRegistry } from '../guilds/hub-kind.registry';
import type { NotificationService } from './notification.service';
import type { NotificationDedupService } from './notification-dedup.service';
import type * as schema from '../drizzle/schema';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

jest.mock('./hub-notification.queries');
jest.mock('./game-affinity-recipients.helpers', () => ({
  findAbsentUserIds: jest.fn(),
}));
const q = jest.mocked(queries);
const absent = jest.mocked(findAbsentUserIds);

const FUTURE = new Date(Date.now() + 86_400_000);

function setup(opts: { claimed?: boolean; marked?: boolean } = {}) {
  const adapter = { memberUserIds: jest.fn().mockResolvedValue([1, 2, 3]) };
  const registry = { forGuild: jest.fn().mockResolvedValue(adapter) };
  const notifications = {
    create: jest.fn().mockResolvedValue(null),
    createMany: jest.fn((inputs: Array<{ userId: number }>) =>
      Promise.resolve(inputs.map(({ userId }) => ({ userId }))),
    ),
    createManyIsolated: jest.fn((inputs: Array<{ userId: number }>) =>
      Promise.resolve(inputs.map(({ userId }) => ({ userId }))),
    ),
  };
  const dedup = {
    checkAndMarkSent: jest.fn().mockResolvedValue(opts.claimed ?? false),
    checkAndMarkSentMany: jest.fn((keys: readonly string[]) =>
      Promise.resolve(new Set(keys)),
    ),
    releaseKey: jest.fn().mockResolvedValue(undefined),
    releaseKeys: jest.fn().mockResolvedValue(undefined),
    isMarked: jest.fn().mockResolvedValue(opts.marked ?? true),
  };
  q.findGuildName.mockResolvedValue('Onyx');
  q.hasPostedEmbed.mockResolvedValue(false);
  q.findPriorEventNoticeUserIds.mockResolvedValue(new Set());
  absent.mockResolvedValue(new Set());
  q.filterGroupRecipients.mockImplementation((_db, ids) =>
    Promise.resolve([...ids]),
  );
  const svc = new HubNotificationService(
    {} as PostgresJsDatabase<typeof schema>,
    registry as unknown as HubKindRegistry,
    notifications as unknown as NotificationService,
    dedup as unknown as NotificationDedupService,
  );
  return { svc, registry, notifications, dedup };
}

/** Every user a late tag wrote a notice for, across all `createMany` calls. */
function taggedIds(notifications: ReturnType<typeof setup>['notifications']) {
  return notifications.createMany.mock.calls.flatMap(([inputs]) =>
    inputs.map(({ userId }) => userId),
  );
}

function lateEvent(over: Partial<queries.LateTagEvent> = {}) {
  return {
    id: 9,
    title: 'Raid night',
    gameId: 4,
    guildId: 7,
    creatorId: 1,
    startTime: FUTURE,
    endTime: new Date(FUTURE.getTime() + 3_600_000),
    cancelledAt: null,
    ...over,
  };
}

describe('HubNotificationService.notifyLeaderPost (D3/D7)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('notifies every member but the author with the headline', async () => {
    const { svc, notifications, dedup } = setup();
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: '**Hi** [all](/events)\nmore',
    });
    expect(dedup.checkAndMarkSent).toHaveBeenCalledWith('hub-post:7', 3600);
    // ROK-2380: one batch for the whole fan-out, never a create() per member.
    expect(notifications.create).not.toHaveBeenCalled();
    expect(notifications.createManyIsolated).toHaveBeenCalledTimes(1);
    const payload = {
      guildId: 7,
      guildName: 'Onyx',
      url: '/hubs/7?post=42#posts',
      postId: 42,
    };
    const notice = {
      type: 'hub_leader_post',
      title: 'New post in Onyx',
      message: 'Hi all',
      payload,
    };
    expect(notifications.createManyIsolated).toHaveBeenCalledWith([
      { userId: 1, ...notice },
      { userId: 3, ...notice },
    ]);
    expect(dedup.releaseKey).not.toHaveBeenCalled();
  });

  it('sends nothing inside the cooldown', async () => {
    const { svc, notifications } = setup({ claimed: true });
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: 'Edit',
    });
    expect(notifications.createManyIsolated).not.toHaveBeenCalled();
  });

  it('sends nothing for a blank post', async () => {
    const { svc, notifications, dedup } = setup();
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: '  \n ',
    });
    expect(dedup.checkAndMarkSent).not.toHaveBeenCalled();
    expect(notifications.createManyIsolated).not.toHaveBeenCalled();
  });

  it('sends nothing when the kind has no live adapter', async () => {
    const { svc, registry, notifications } = setup();
    registry.forGuild.mockResolvedValue(undefined);
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: 'Hi',
    });
    expect(notifications.createManyIsolated).not.toHaveBeenCalled();
  });
});

describe('HubNotificationService.notifyLeaderPost cooldown give-back (D7)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('claims no cooldown when resolving recipients throws', async () => {
    const { svc, registry, dedup } = setup();
    registry.forGuild.mockRejectedValue(new Error('db down'));
    await expect(
      svc.notifyLeaderPost({ guildId: 7, actorId: 2, postId: 42, body: 'Hi' }),
    ).rejects.toThrow('db down');
    expect(dedup.checkAndMarkSent).not.toHaveBeenCalled();
  });

  it('claims no cooldown when nobody is left to notify', async () => {
    const { svc, notifications, dedup } = setup();
    q.filterGroupRecipients.mockResolvedValue([]);
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: 'Hi',
    });
    expect(dedup.checkAndMarkSent).not.toHaveBeenCalled();
    expect(notifications.createManyIsolated).not.toHaveBeenCalled();
  });

  it('gives the cooldown back, without throwing, when the batch fails', async () => {
    const { svc, notifications, dedup } = setup();
    notifications.createManyIsolated.mockRejectedValue(new Error('boom'));
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: 'Hi',
    });
    expect(dedup.checkAndMarkSent).toHaveBeenCalledWith('hub-post:7', 3600);
    expect(dedup.releaseKey).toHaveBeenCalledWith('hub-post:7');
  });
});

describe('HubNotificationService.notifyLeaderPost opted-out recipients (Codex r2)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('gives the cooldown back when every recipient opted out (no row stored)', async () => {
    const { svc, notifications, dedup } = setup();
    notifications.createManyIsolated.mockResolvedValue([]);
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: 'Hi',
    });
    expect(notifications.createManyIsolated).toHaveBeenCalledTimes(1);
    expect(dedup.releaseKey).toHaveBeenCalledWith('hub-post:7');
  });

  it('keeps the cooldown once one notice is actually stored', async () => {
    const { svc, notifications, dedup } = setup();
    notifications.createManyIsolated.mockResolvedValue([{ userId: 3 }]);
    await svc.notifyLeaderPost({
      guildId: 7,
      actorId: 2,
      postId: 42,
      body: 'Hi',
    });
    expect(dedup.releaseKey).not.toHaveBeenCalled();
  });
});

describe('HubNotificationService.notifyLateTag (D6b)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('notifies the group of an announced, upcoming event once per user', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications, dedup } = setup();
    await svc.notifyLateTag(9);
    expect(dedup.isMarked).toHaveBeenCalledWith('game-alert:event:9');
    expect(dedup.checkAndMarkSentMany).toHaveBeenCalledWith(
      ['event-notice:9:user:2', 'event-notice:9:user:3'],
      expect.any(Number),
    );
    expect(taggedIds(notifications)).toEqual([2, 3]);
    expect(notifications.createMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          userId: 3,
          type: 'hub_event_tagged',
          title: 'Raid night',
          message: 'Tagged to Onyx',
          payload: {
            eventId: 9,
            gameId: 4,
            guildId: 7,
            guildName: 'Onyx',
            startTime: FUTURE.toISOString(),
            endTime: new Date(FUTURE.getTime() + 3_600_000).toISOString(),
            url: '/events/9',
          },
        },
      ]),
    );
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('skips a member away on the event date (ROK-503)', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications } = setup();
    absent.mockResolvedValue(new Set([2]));
    await svc.notifyLateTag(9);
    expect(absent).toHaveBeenCalledWith({}, [2, 3], FUTURE.toISOString());
    expect(taggedIds(notifications)).toEqual([3]);
  });

  it('does nothing before the event is announced', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications } = setup({ marked: false });
    await svc.notifyLateTag(9);
    expect(notifications.createMany).not.toHaveBeenCalled();
  });

  it('does nothing once the event has started', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent({ startTime: new Date(0) }));
    const { svc, notifications } = setup();
    await svc.notifyLateTag(9);
    expect(notifications.createMany).not.toHaveBeenCalled();
  });

  it('does nothing for an untagged event', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent({ guildId: null }));
    const { svc, notifications } = setup();
    await svc.notifyLateTag(9);
    expect(notifications.createMany).not.toHaveBeenCalled();
  });
});

describe('HubNotificationService.notifyLateTag batched send (L4407)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('claims every member in one call and writes them in one createMany', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, registry, notifications, dedup } = setup();
    registry.forGuild.mockResolvedValue({
      memberUserIds: jest.fn().mockResolvedValue([1, 2, 3, 4, 5]),
    });
    await svc.notifyLateTag(9);
    expect(dedup.checkAndMarkSentMany).toHaveBeenCalledTimes(1);
    expect(dedup.checkAndMarkSent).not.toHaveBeenCalled();
    expect(notifications.createMany).toHaveBeenCalledTimes(1);
    expect(taggedIds(notifications)).toEqual([2, 3, 4, 5]);
  });

  it('skips a member another path already claimed', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications, dedup } = setup();
    dedup.checkAndMarkSentMany.mockResolvedValue(
      new Set(['event-notice:9:user:3']),
    );
    await svc.notifyLateTag(9);
    expect(taggedIds(notifications)).toEqual([3]);
  });

  it('gives the claim back for a member whose bell AND Discord are both off', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications, dedup } = setup();
    notifications.createMany.mockResolvedValue([{ userId: 3 }]);
    await svc.notifyLateTag(9);
    expect(dedup.releaseKeys).toHaveBeenCalledWith(['event-notice:9:user:2']);
  });
});

describe('HubNotificationService.notifyLateTag announce + prior-notice dedup (Codex r1)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('treats an event whose embed the scheduler posted as announced', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications } = setup({ marked: false });
    q.hasPostedEmbed.mockResolvedValue(true);
    await svc.notifyLateTag(9);
    expect(q.hasPostedEmbed).toHaveBeenCalledWith({}, 9);
    expect(taggedIds(notifications)).toEqual([2, 3]);
  });

  it('skips a member who already has a notice for the event, and claims for them', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications, dedup } = setup();
    q.findPriorEventNoticeUserIds.mockResolvedValue(new Set([2]));
    await svc.notifyLateTag(9);
    expect(q.findPriorEventNoticeUserIds).toHaveBeenCalledWith({}, 9, [2, 3]);
    expect(taggedIds(notifications)).toEqual([3]);
    expect(dedup.checkAndMarkSentMany).toHaveBeenCalledWith(
      ['event-notice:9:user:2'],
      expect.any(Number),
    );
  });
});

describe('HubNotificationService.notifyLateTag group-only announcement (Codex r8)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('fans out a late tag when only the group-only announce marker is claimed', async () => {
    q.findLateTagEvent.mockResolvedValue(lateEvent());
    const { svc, notifications, dedup } = setup();
    dedup.isMarked.mockImplementation((key: string) =>
      Promise.resolve(key === 'game-alert-group:event:9'),
    );
    await svc.notifyLateTag(9);
    expect(dedup.isMarked).toHaveBeenCalledWith('game-alert-group:event:9');
    expect(taggedIds(notifications)).toEqual([2, 3]);
  });
});
