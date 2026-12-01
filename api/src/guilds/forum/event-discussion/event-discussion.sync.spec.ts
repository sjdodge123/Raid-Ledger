/**
 * ROK-2272 S0a — the event thread write window is 1 h after the scheduled
 * end (was 24 h). One deadline drives the RL write gate, the inbound gate and
 * the Discord lock sweep.
 */
import {
  eventWriteClosesAt,
  WRITE_GRACE_MS,
  writeClosesAtFor,
} from './event-discussion.sync';

const HOUR = 3_600_000;

describe('writeClosesAtFor (ROK-2272)', () => {
  it('closes writes exactly 1 h after the scheduled end', () => {
    const end = new Date('2026-11-20T20:00:00.000Z');
    expect(writeClosesAtFor(end).toISOString()).toBe(
      '2026-11-20T21:00:00.000Z',
    );
  });

  it('WRITE_GRACE_MS is 1 h, not 24 h', () => {
    expect(WRITE_GRACE_MS).toBe(HOUR);
  });
});

describe('eventWriteClosesAt (ROK-2392)', () => {
  const end = new Date('2026-12-01T20:00:00.000Z');
  const at = (d: Date) => eventWriteClosesAt({ end, cancelledAt: d });

  it('uncancelled: end + grace', () => {
    expect(eventWriteClosesAt({ end, cancelledAt: null })).toEqual(
      writeClosesAtFor(end),
    );
  });

  it('cancelled before the end: cancel + grace', () => {
    const cancel = new Date('2026-12-01T12:00:00.000Z');
    expect(at(cancel)).toEqual(writeClosesAtFor(cancel));
  });

  it('cancelled after the end: end + grace, never later', () => {
    expect(at(new Date('2026-12-02T03:00:00.000Z'))).toEqual(
      writeClosesAtFor(end),
    );
  });
});
