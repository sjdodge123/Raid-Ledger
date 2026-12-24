import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { DrizzleAsyncProvider } from '../../../drizzle/drizzle.module';
import { NotificationService } from '../../../notifications/notification.service';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import * as pollQueries from './roster-ping.poll.queries';
import * as queries from './roster-ping.queries';
import { ROSTER_PING_SENT } from './roster-ping.events';
import type { RosterPingAuthor, RosterPingRow } from './roster-ping.recipients';
import {
  EventRosterPingService,
  type RosterPingRequest,
} from './roster-ping.service';

jest.mock('./roster-ping.queries');
jest.mock('./roster-ping.poll.queries');
const q = jest.mocked(queries);
const pq = jest.mocked(pollQueries);

const NOW = new Date('2026-12-01T12:00:00.000Z');
const END = new Date('2026-12-01T15:00:00.000Z');
const OPEN_EVENT = { title: 'Raid Night', end: END, cancelledAt: null };
const ALICE: RosterPingAuthor = { userId: 1, discordId: '111', name: 'Alice' };
const row = (
  status: string,
  userId: number | null,
  discordId: string | null,
): RosterPingRow => ({ status, userId, discordId });
const ROSTER = [
  row('signed_up', 1, '111'),
  row('signed_up', 2, '222'),
  row('tentative', 3, 'local:3'),
  row('signed_up', null, '444'),
];

function req(
  body: string,
  author: RosterPingAuthor = ALICE,
): RosterPingRequest {
  return { eventId: 7, body, author };
}

async function build(set: jest.Mock = jest.fn().mockResolvedValue('OK')) {
  const redis = {
    set,
    pttl: jest.fn().mockResolvedValue(240_500),
  };
  const createManyIsolated = jest.fn().mockResolvedValue([]);
  const emit = jest.fn();
  const mod = await Test.createTestingModule({
    providers: [
      EventRosterPingService,
      { provide: DrizzleAsyncProvider, useValue: {} },
      { provide: REDIS_CLIENT, useValue: redis },
      { provide: NotificationService, useValue: { createManyIsolated } },
      { provide: EventEmitter2, useValue: { emit } },
    ],
  }).compile();
  const svc = mod.get(EventRosterPingService);
  return { svc, redis, createManyIsolated, emit };
}

beforeEach(() => {
  jest.resetAllMocks();
  q.findRosterPingEvent.mockResolvedValue(OPEN_EVENT);
  q.isRosterSignupByUser.mockResolvedValue(true);
  q.isRosterSignupByDiscord.mockResolvedValue(false);
  q.listRosterPingRecipients.mockResolvedValue(ROSTER);
});

describe('EventRosterPingService.request (ROK-2390)', () => {
  it('returns null and reads nothing when there is no @event token', async () => {
    const { svc } = await build();
    await expect(
      svc.request(req('see `@event` later'), NOW),
    ).resolves.toBeNull();
    expect(q.findRosterPingEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['deleted', null],
    [
      'cancelled',
      { ...OPEN_EVENT, cancelledAt: new Date('2026-12-01T10:00:00Z') },
    ],
    ['ended', { ...OPEN_EVENT, end: new Date('2026-12-01T11:59:59Z') }],
  ])('returns null for a %s event', async (_label, event) => {
    q.findRosterPingEvent.mockResolvedValue(event);
    const { svc, redis, createManyIsolated } = await build();
    await expect(svc.request(req('@event'), NOW)).resolves.toBeNull();
    expect(redis.set).not.toHaveBeenCalled();
    expect(createManyIsolated).not.toHaveBeenCalled();
  });

  it('an author who is not signed up (organiser included) gets not_signed_up and claims nothing', async () => {
    q.isRosterSignupByUser.mockResolvedValue(false);
    const web: RosterPingAuthor = { userId: 9, discordId: null, name: 'Org' };
    const { svc, redis } = await build();
    await expect(svc.request(req('@event', web), NOW)).resolves.toEqual({
      status: 'not_signed_up',
    });
    expect(q.isRosterSignupByDiscord).not.toHaveBeenCalled();
    expect(q.listRosterPingRecipients).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('an anonymous Discord author is checked by Discord id', async () => {
    q.isRosterSignupByDiscord.mockResolvedValue(true);
    const anon: RosterPingAuthor = {
      userId: null,
      discordId: '444',
      name: 'Anon',
    };
    const { svc } = await build();
    await expect(svc.request(req('@event', anon), NOW)).resolves.toEqual({
      status: 'sent',
      pinged: 3,
    });
    expect(q.isRosterSignupByUser).not.toHaveBeenCalled();
    expect(q.isRosterSignupByDiscord).toHaveBeenCalledWith({}, 7, '444');
  });
});

describe('EventRosterPingService.request — outcomes (ROK-2390)', () => {
  it('nobody else signed up → nobody, no claim, no bell, no emit', async () => {
    q.listRosterPingRecipients.mockResolvedValue([row('signed_up', 1, '111')]);
    const { svc, redis, createManyIsolated, emit } = await build();
    await expect(svc.request(req('@event'), NOW)).resolves.toEqual({
      status: 'nobody',
    });
    expect(redis.set).not.toHaveBeenCalled();
    expect(createManyIsolated).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('inside the cooldown → retryInSec, no bell, no emit', async () => {
    const { svc, createManyIsolated, emit } = await build(
      jest.fn().mockResolvedValue(null),
    );
    await expect(svc.request(req('@event'), NOW)).resolves.toEqual({
      status: 'cooldown',
      retryInSec: 241,
    });
    expect(createManyIsolated).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('a Redis failure fails closed: null, no bell, no emit', async () => {
    const { svc, createManyIsolated, emit } = await build(
      jest.fn().mockRejectedValue(new Error('redis down')),
    );
    await expect(svc.request(req('@event'), NOW)).resolves.toBeNull();
    expect(createManyIsolated).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});

describe('EventRosterPingService.request — sent (ROK-2390)', () => {
  it('sends bells (no Discord DM, no payload.eventId) and emits the mention, author excluded', async () => {
    const { svc, createManyIsolated, emit } = await build();
    await expect(
      svc.request(req('Heads up @event, start moved'), NOW),
    ).resolves.toEqual({ status: 'sent', pinged: 3 });
    const bell = {
      type: 'event_roster_ping',
      title: 'Alice pinged the roster',
      message: 'Raid Night: "Heads up start moved"',
      payload: { link: '/events/7?discussion=1', rosterPingEventId: 7 },
      expiresAt: new Date('2026-12-02T15:00:00.000Z'),
      skipDiscord: true,
    };
    expect(createManyIsolated).toHaveBeenCalledWith([
      { userId: 2, ...bell },
      { userId: 3, ...bell },
    ]);
    expect(emit).toHaveBeenCalledWith(ROSTER_PING_SENT, {
      eventId: 7,
      authorName: 'Alice',
      discordIds: ['222', '444'],
    });
  });

  it('does not emit when nobody has a real Discord id', async () => {
    q.listRosterPingRecipients.mockResolvedValue([
      row('signed_up', 3, 'local:3'),
    ]);
    const { svc, createManyIsolated, emit } = await build();
    await expect(svc.request(req('@event'), NOW)).resolves.toEqual({
      status: 'sent',
      pinged: 1,
    });
    expect(createManyIsolated).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });
});

describe('ROK-2393 — one cooldown for the role and text forms', () => {
  it('a role-form ping puts the text form on cooldown (same event key)', async () => {
    const set = jest
      .fn()
      .mockResolvedValueOnce('OK')
      .mockResolvedValueOnce(null);
    const { svc, createManyIsolated } = await build(set);
    // What the Discord edge's roleMentionAsToken makes of `<@&900> start moved`.
    const roleForm = ' @event  start moved';
    await expect(svc.request(req(roleForm), NOW)).resolves.toMatchObject({
      status: 'sent',
    });
    await expect(svc.request(req('@event again'), NOW)).resolves.toMatchObject({
      status: 'cooldown',
    });
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1]?.[0]).toBe(set.mock.calls[0]?.[0]);
    expect(createManyIsolated).toHaveBeenCalledTimes(1);
  });
});

describe('EventRosterPingService.request — a scheduling poll', () => {
  const pollReq = (author: RosterPingAuthor = ALICE): RosterPingRequest => ({
    matchId: 8,
    body: '@event can anyone do Tuesday?',
    author,
  });

  beforeEach(() => {
    pq.findRosterPingPoll.mockResolvedValue({
      title: 'Reschedule: Deadmines',
      lineupId: 3,
      linkedEventId: 7,
    });
    pq.listPollPingRecipients.mockResolvedValue(ROSTER);
  });

  it('pings the poll audience: bells link the poll page, the mention carries the poll', async () => {
    const { svc, redis, createManyIsolated, emit } = await build();
    await expect(svc.request(pollReq(), NOW)).resolves.toEqual({
      status: 'sent',
      pinged: 3,
    });
    expect(pq.listPollPingRecipients).toHaveBeenCalledWith({}, 8, 7);
    expect(redis.set.mock.calls[0]?.[0]).toBe(
      'event-roster-ping:cooldown:poll:8',
    );
    const bell = {
      type: 'event_roster_ping',
      title: 'Alice pinged the roster',
      message: 'Reschedule: Deadmines: "can anyone do Tuesday?"',
      payload: {
        link: '/community-lineup/3/schedule/8',
        rosterPingMatchId: 8,
      },
      expiresAt: new Date('2026-12-08T12:00:00.000Z'),
      skipDiscord: true,
    };
    expect(createManyIsolated).toHaveBeenCalledWith([
      { userId: 2, ...bell },
      { userId: 3, ...bell },
    ]);
    expect(emit).toHaveBeenCalledWith(ROSTER_PING_SENT, {
      matchId: 8,
      authorName: 'Alice',
      discordIds: ['222', '444'],
    });
  });

  it('an author outside the poll audience pings nobody', async () => {
    const stranger = { userId: 99, discordId: '999', name: 'Zed' };
    const { svc, redis, emit } = await build();
    await expect(svc.request(pollReq(stranger), NOW)).resolves.toEqual({
      status: 'not_signed_up',
    });
    expect(redis.set).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('a closed or missing poll → null', async () => {
    pq.findRosterPingPoll.mockResolvedValue(null);
    const { svc } = await build();
    await expect(svc.request(pollReq(), NOW)).resolves.toBeNull();
  });
});
