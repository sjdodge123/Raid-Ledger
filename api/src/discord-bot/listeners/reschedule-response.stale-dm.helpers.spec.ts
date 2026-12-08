/**
 * ROK-2435 — unit tests for the out-of-date reschedule DM refusal.
 */
import type { ButtonInteraction } from 'discord.js';
import {
  announcedStartOf,
  buildStaleRescheduleDmReply,
  isStaleRescheduleDm,
  replyIfStaleRescheduleDm,
} from './reschedule-response.stale-dm.helpers';

const START = new Date('2026-12-20T20:00:00.000Z');
const MOVED = new Date('2026-12-21T19:00:00.000Z');
const START_UNIX = Math.floor(START.getTime() / 1000);
const event: { id: number; duration: [Date, Date] } = {
  id: 42,
  duration: [START, new Date('2026-12-20T23:00:00.000Z')],
};

/** A settings slice returning `clientUrl` as the trusted client URL. */
function settingsWith(clientUrl: string | null): {
  getTrustedClientUrl: jest.Mock;
} {
  return { getTrustedClientUrl: jest.fn().mockResolvedValue(clientUrl) };
}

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

describe('buildStaleRescheduleDmReply', () => {
  it('names the current start as a Discord timestamp and links the page', () => {
    expect(
      buildStaleRescheduleDmReply(START, 'https://raid.example/events/42'),
    ).toBe(
      `This message is out of date: the event now starts <t:${START_UNIX}:F>. ` +
        'Please respond on the event page instead: https://raid.example/events/42',
    );
  });

  it('drops the link when no client URL is configured', () => {
    expect(buildStaleRescheduleDmReply(START, null)).toBe(
      `This message is out of date: the event now starts <t:${START_UNIX}:F>. ` +
        'Please respond on the event page instead.',
    );
  });

  it('never points at a "newest reschedule message" (a delay sends none)', () => {
    expect(buildStaleRescheduleDmReply(START, null)).not.toMatch(/newest/i);
  });
});

describe('replyIfStaleRescheduleDm', () => {
  it('refuses a press on a DM announcing an old time with the current start', async () => {
    const { i, editReply } = pressOn(MOVED.toISOString());
    const settings = settingsWith('https://raid.example/');
    await expect(replyIfStaleRescheduleDm(i, event, settings)).resolves.toBe(
      true,
    );
    expect(editReply).toHaveBeenCalledWith({
      content: buildStaleRescheduleDmReply(
        START,
        'https://raid.example/events/42',
      ),
    });
  });

  it('refuses without a link when no trusted client URL exists', async () => {
    const { i, editReply } = pressOn(MOVED.toISOString());
    await replyIfStaleRescheduleDm(i, event, settingsWith(null));
    expect(editReply).toHaveBeenCalledWith({
      content: buildStaleRescheduleDmReply(START, null),
    });
  });

  it('lets a press on the current DM through without replying', async () => {
    const { i, editReply } = pressOn(START.toISOString());
    const settings = settingsWith('https://raid.example');
    await expect(replyIfStaleRescheduleDm(i, event, settings)).resolves.toBe(
      false,
    );
    expect(editReply).not.toHaveBeenCalled();
    expect(settings.getTrustedClientUrl).not.toHaveBeenCalled();
  });

  it('lets a press on a DM with no embed timestamp through', async () => {
    const { i, editReply } = pressOn(undefined);
    const settings = settingsWith('https://raid.example');
    await expect(replyIfStaleRescheduleDm(i, event, settings)).resolves.toBe(
      false,
    );
    expect(editReply).not.toHaveBeenCalled();
  });
});
