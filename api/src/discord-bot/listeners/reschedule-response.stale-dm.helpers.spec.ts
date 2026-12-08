/**
 * ROK-2435 — unit tests for the out-of-date reschedule DM refusal.
 */
import type { ButtonInteraction } from 'discord.js';
import {
  announcedStartOf,
  isStaleRescheduleDm,
  replyIfStaleRescheduleDm,
  RESCHEDULE_STALE_DM_REPLY,
} from './reschedule-response.stale-dm.helpers';

const START = new Date('2026-12-20T20:00:00.000Z');
const MOVED = new Date('2026-12-21T19:00:00.000Z');
const event: { duration: [Date, Date] } = {
  duration: [START, new Date('2026-12-20T23:00:00.000Z')],
};

/** A press on a DM whose embed timestamp is `stamp`. */
function pressOn(stamp: string | null | undefined): {
  i: ButtonInteraction;
  editReply: jest.Mock;
} {
  const editReply = jest.fn().mockResolvedValue(undefined);
  const embeds = stamp === undefined ? [] : [{ timestamp: stamp }];
  const i = { message: { embeds }, editReply } as unknown as ButtonInteraction;
  return { i, editReply };
}

describe('announcedStartOf', () => {
  it('reads the first embed timestamp as a Date', () => {
    const at = announcedStartOf({
      embeds: [{ timestamp: START.toISOString() }],
    } as never);
    expect(at?.toISOString()).toBe(START.toISOString());
  });

  it('reads Discord’s +00:00 microsecond form', () => {
    const at = announcedStartOf({
      embeds: [{ timestamp: '2026-12-20T20:00:00.000000+00:00' }],
    } as never);
    expect(at?.toISOString()).toBe(START.toISOString());
  });

  it.each([
    ['no embeds', { embeds: [] }],
    ['a null timestamp', { embeds: [{ timestamp: null }] }],
    ['an unparseable timestamp', { embeds: [{ timestamp: 'not a date' }] }],
    ['no message', undefined],
  ])('returns null for %s', (_label, message) => {
    expect(announcedStartOf(message as never)).toBeNull();
  });
});

describe('isStaleRescheduleDm', () => {
  it('is false when the DM announced the current start', () => {
    expect(isStaleRescheduleDm(new Date(START), event)).toBe(false);
  });

  it('ignores sub-second differences', () => {
    expect(isStaleRescheduleDm(new Date(START.getTime() + 400), event)).toBe(
      false,
    );
  });

  it('is true when the event has moved since the DM', () => {
    expect(isStaleRescheduleDm(MOVED, event)).toBe(true);
  });

  it('is false when the DM carries no announced time (pre-change shape)', () => {
    expect(isStaleRescheduleDm(null, event)).toBe(false);
  });
});

describe('replyIfStaleRescheduleDm', () => {
  it('refuses a press on a DM announcing an old time', async () => {
    const { i, editReply } = pressOn(MOVED.toISOString());
    await expect(replyIfStaleRescheduleDm(i, event)).resolves.toBe(true);
    expect(editReply).toHaveBeenCalledWith({
      content: RESCHEDULE_STALE_DM_REPLY,
    });
  });

  it('lets a press on the current DM through without replying', async () => {
    const { i, editReply } = pressOn(START.toISOString());
    await expect(replyIfStaleRescheduleDm(i, event)).resolves.toBe(false);
    expect(editReply).not.toHaveBeenCalled();
  });

  it('lets a press on a DM with no embed timestamp through', async () => {
    const { i, editReply } = pressOn(undefined);
    await expect(replyIfStaleRescheduleDm(i, event)).resolves.toBe(false);
    expect(editReply).not.toHaveBeenCalled();
  });
});
