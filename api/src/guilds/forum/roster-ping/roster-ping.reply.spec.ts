import type { HubForumReply } from '@raid-ledger/contract';
import {
  pingAfterReply,
  rosterPingEventId,
  withRosterPing,
} from './roster-ping.reply';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const reply = {
  id: 40,
  body: 'go @event',
  author: { userId: 9, displayName: 'Ana', avatarUrl: null },
} as unknown as HubForumReply;
const attached = { eventId: 5, eventDetachedAt: null };

function setup() {
  const pings = { request: jest.fn().mockResolvedValue(null) };
  const logger = { warn: jest.fn() };
  return { pings, logger };
}

describe('ROK-2390 rosterPingEventId', () => {
  it('an attached event thread → its event; plain or detached → null', () => {
    expect(rosterPingEventId(attached)).toBe(5);
    expect(rosterPingEventId({ eventId: null, eventDetachedAt: null })).toBe(
      null,
    );
    expect(rosterPingEventId({ eventId: 5, eventDetachedAt: NOW })).toBe(null);
  });
});

describe('ROK-2390 pingAfterReply', () => {
  it('hands the body + author to the ping once and returns its outcome', async () => {
    const { pings, logger } = setup();
    pings.request.mockResolvedValue({ status: 'sent', pinged: 3 });
    const posted = { thread: attached, actorId: 9, reply, now: NOW };
    const out = await pingAfterReply(pings, logger, posted);
    expect(out).toEqual({ status: 'sent', pinged: 3 });
    expect(pings.request).toHaveBeenCalledTimes(1);
    expect(pings.request).toHaveBeenCalledWith(
      {
        eventId: 5,
        body: 'go @event',
        author: { userId: 9, discordId: null, name: 'Ana' },
      },
      NOW,
    );
  });

  it('a detached thread never asks for a ping', async () => {
    const { pings, logger } = setup();
    const thread = { eventId: 5, eventDetachedAt: NOW };
    const posted = { thread, actorId: 9, reply, now: NOW };
    expect(await pingAfterReply(pings, logger, posted)).toBeNull();
    expect(pings.request).not.toHaveBeenCalled();
  });

  it('a failed ping is logged and never fails the reply', async () => {
    const { pings, logger } = setup();
    pings.request.mockRejectedValue(new Error('redis down'));
    const posted = { thread: attached, actorId: 9, reply, now: NOW };
    expect(await pingAfterReply(pings, logger, posted)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      'Roster ping for event 5 failed: redis down',
    );
  });
});

describe('ROK-2390 withRosterPing', () => {
  it('adds rosterPing only when there is an outcome', () => {
    expect(withRosterPing(reply, null)).toBe(reply);
    expect(withRosterPing(reply, { status: 'nobody' })).toEqual({
      ...reply,
      rosterPing: { status: 'nobody' },
    });
  });
});
