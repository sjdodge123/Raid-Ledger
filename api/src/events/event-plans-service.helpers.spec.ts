/**
 * Unit tests for the poll-results guard (ROK-2350): a plan with no Discord
 * poll message (a seeded demo plan) must read as "no votes yet" instead of
 * reaching Discord with null ids and 503-ing the results view.
 */
import { pollMessageRef } from './event-plans-service.helpers';

describe('pollMessageRef', () => {
  it('returns null when the plan has no poll message id', () => {
    expect(
      pollMessageRef({ pollChannelId: 'chan-1', pollMessageId: null }),
    ).toBeNull();
  });

  it('returns null when the plan has no poll channel id', () => {
    expect(
      pollMessageRef({ pollChannelId: null, pollMessageId: 'msg-1' }),
    ).toBeNull();
  });

  it('returns null for a plan that never posted a poll', () => {
    expect(pollMessageRef({ pollChannelId: null, pollMessageId: null })).toBe(
      null,
    );
  });

  it('returns both ids when the poll message exists', () => {
    expect(
      pollMessageRef({ pollChannelId: 'chan-1', pollMessageId: 'msg-1' }),
    ).toEqual({ channelId: 'chan-1', messageId: 'msg-1' });
  });
});
