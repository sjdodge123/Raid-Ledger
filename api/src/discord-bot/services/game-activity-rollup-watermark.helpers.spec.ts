/**
 * Missed-cron watermark (ROK-2437): pure cutoff and batching logic. The DB
 * read and the end-to-end catch-up are covered by
 * game-activity-rollup-watermark.integration.spec.ts.
 */
import {
  CATCH_UP_CHUNK_MS,
  catchUpWindows,
  lookbackStart,
  pickRollupSince,
  prunedAnchorWarning,
} from './game-activity-rollup-watermark.helpers';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-06-15T05:00:40Z');
const LOOKBACK = lookbackStart(NOW);

describe('lookbackStart', () => {
  it('is 48 hours before now', () => {
    expect(NOW.getTime() - LOOKBACK.getTime()).toBe(48 * HOUR);
  });
});

describe('pickRollupSince', () => {
  it('keeps the 48 h lookback after a normal daily run', () => {
    const lastCompletedAt = new Date(NOW.getTime() - DAY);
    expect(
      pickRollupSince(LOOKBACK, { lastCompletedAt, oldestRecordedAt: null }),
    ).toEqual(LOOKBACK);
  });

  it('widens to one hour before the last completed run after an outage', () => {
    const lastCompletedAt = new Date(NOW.getTime() - 5 * DAY);
    expect(
      pickRollupSince(LOOKBACK, { lastCompletedAt, oldestRecordedAt: null }),
    ).toEqual(new Date(lastCompletedAt.getTime() - HOUR));
  });

  it('prefers the last completed run over older failed runs', () => {
    const lastCompletedAt = new Date(NOW.getTime() - 3 * DAY);
    const oldestRecordedAt = new Date(NOW.getTime() - 40 * DAY);
    expect(
      pickRollupSince(LOOKBACK, { lastCompletedAt, oldestRecordedAt }),
    ).toEqual(new Date(lastCompletedAt.getTime() - HOUR));
  });

  it('falls back to the oldest kept run when no completed run survives pruning', () => {
    const oldestRecordedAt = new Date(NOW.getTime() - 50 * DAY);
    expect(
      pickRollupSince(LOOKBACK, { lastCompletedAt: null, oldestRecordedAt }),
    ).toEqual(new Date(oldestRecordedAt.getTime() - HOUR));
  });

  it('falls back to the 48 h lookback with no history at all', () => {
    expect(
      pickRollupSince(LOOKBACK, {
        lastCompletedAt: null,
        oldestRecordedAt: null,
      }),
    ).toEqual(LOOKBACK);
  });
});

describe('catchUpWindows', () => {
  it('is one open-ended window for a normal 48 h run', () => {
    expect(catchUpWindows(LOOKBACK, NOW)).toEqual([
      { from: LOOKBACK, until: null },
    ]);
  });

  it('splits a long gap into contiguous 7-day batches ending open', () => {
    const since = new Date(NOW.getTime() - 20 * DAY);
    const windows = catchUpWindows(since, NOW);

    expect(windows).toEqual([
      { from: since, until: new Date(since.getTime() + CATCH_UP_CHUNK_MS) },
      {
        from: new Date(since.getTime() + CATCH_UP_CHUNK_MS),
        until: new Date(since.getTime() + 2 * CATCH_UP_CHUNK_MS),
      },
      { from: new Date(since.getTime() + 2 * CATCH_UP_CHUNK_MS), until: null },
    ]);
  });
});

describe('prunedAnchorWarning', () => {
  it('is silent while a completed run is kept', () => {
    expect(
      prunedAnchorWarning({
        lastCompletedAt: new Date(NOW.getTime() - DAY),
        oldestRecordedAt: new Date(NOW.getTime() - 40 * DAY),
      }),
    ).toBeNull();
  });

  it('is silent with no history at all', () => {
    expect(
      prunedAnchorWarning({ lastCompletedAt: null, oldestRecordedAt: null }),
    ).toBeNull();
  });

  it('names the oldest kept run when pruning left no completed run', () => {
    const oldestRecordedAt = new Date(NOW.getTime() - 50 * DAY);
    expect(
      prunedAnchorWarning({ lastCompletedAt: null, oldestRecordedAt }),
    ).toContain(oldestRecordedAt.toISOString());
  });
});
