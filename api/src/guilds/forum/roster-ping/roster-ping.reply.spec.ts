import type { HubForumReply } from '@raid-ledger/contract';
import {
  pingAfterReply,
  rosterPingSubject,
  withRosterPing,
} from './roster-ping.reply';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const reply = {
  id: 40,
  body: 'go @event',
  author: { userId: 9, displayName: 'Ana', avatarUrl: null },
} as unknown as HubForumReply;
const attached = { eventId: 5, matchId: null, eventDetachedAt: null };
const pollThread = { eventId: null, matchId: 8, eventDetachedAt: null };

function setup() {
  const pings = { request: jest.fn().mockResolvedValue(null) };
  const logger = { warn: jest.fn() };
  return { pings, logger };
}

describe('ROK-2390 rosterPingSubject', () => {
  it('an attached event or poll thread → its subject; plain or detached → null', () => {
    expect(rosterPingSubject(attached)).toEqual({ eventId: 5 });
    expect(rosterPingSubject(pollThread)).toEqual({ matchId: 8 });
    expect(rosterPingSubject({ ...attached, eventId: null })).toBeNull();
    const eventDetachedAt = NOW;
    expect(rosterPingSubject({ ...attached, eventDetachedAt })).toBeNull();
    expect(rosterPingSubject({ ...pollThread, eventDetachedAt })).toBeNull();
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

  it('a poll thread reply asks for a ping of its poll', async () => {
    const { pings, logger } = setup();
    const posted = { thread: pollThread, actorId: 9, reply, now: NOW };
    await pingAfterReply(pings, logger, posted);
    expect(pings.request).toHaveBeenCalledWith(
      expect.objectContaining({ matchId: 8, body: 'go @event' }),
      NOW,
    );
  });

  it('a detached thread never asks for a ping', async () => {
    const { pings, logger } = setup();
    const thread = { ...attached, eventDetachedAt: NOW };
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
