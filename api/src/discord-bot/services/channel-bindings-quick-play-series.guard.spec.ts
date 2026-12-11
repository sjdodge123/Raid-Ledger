/**
 * ROK-2413 — an admin edit never leaves a series-scoped binding with the Quick
 * Play Announcements purpose (the Quick Play lookup reads only non-series rows).
 */
import { BadRequestException } from '@nestjs/common';
import {
  QUICK_PLAY_FORBIDS_SERIES_CODE,
  QUICK_PLAY_SERIES_EDIT_ERROR,
} from '@raid-ledger/contract';
import { assertQuickPlayNotSeries } from './channel-bindings-quick-play-series.guard';
import {
  assertResolvedUpdateTriple,
  assertUpsertTriple,
} from './channel-bindings-invariant.helpers';

const QP = 'quick-play-announcements';

function refusal(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return 'no throw';
}

function seriesRow(bindingPurpose: string) {
  return {
    channelType: 'text',
    bindingPurpose,
    gameId: 7,
    guildId: 'g',
    channelId: 'c',
    recurrenceGroupId: 'series-1',
  };
}

describe('assertQuickPlayNotSeries (ROK-2413)', () => {
  it('refuses Quick Play on a series row with the code and copy', () => {
    const err = refusal(() => assertQuickPlayNotSeries(QP, 'series-1'));
    expect(err).toBeInstanceOf(BadRequestException);
    const body =
      err instanceof BadRequestException ? err.getResponse() : undefined;
    expect(body).toEqual({
      message: 'Invalid channel binding',
      code: QUICK_PLAY_FORBIDS_SERIES_CODE,
      field: 'bindingPurpose',
      errors: [`bindingPurpose: ${QUICK_PLAY_SERIES_EDIT_ERROR}`],
    });
    expect(QUICK_PLAY_FORBIDS_SERIES_CODE).toBe(
      'BINDING_QUICK_PLAY_FORBIDS_SERIES',
    );
  });

  it.each([null, undefined])(
    'allows Quick Play on a non-series row (recurrenceGroupId %p)',
    (series) => {
      expect(() => assertQuickPlayNotSeries(QP, series)).not.toThrow();
    },
  );

  it('allows every other purpose on a series row', () => {
    for (const purpose of [
      'game-announcements',
      'game-voice-monitor',
      'general-lobby',
    ]) {
      expect(() => assertQuickPlayNotSeries(purpose, 'series-1')).not.toThrow();
    }
  });
});

describe('assertResolvedUpdateTriple — Quick Play on a series row (ROK-2413)', () => {
  const codeOf = (fn: () => unknown): unknown => {
    const err = refusal(fn);
    if (!(err instanceof BadRequestException)) return err;
    const body = err.getResponse();
    return typeof body === 'object' && 'code' in body ? body.code : body;
  };

  it('refuses a PATCH that flips a series Announcements row to Quick Play', () => {
    const row = seriesRow('game-announcements');
    expect(
      codeOf(() =>
        assertResolvedUpdateTriple(row, { bindingPurpose: QP }, 'b'),
      ),
    ).toBe(QUICK_PLAY_FORBIDS_SERIES_CODE);
  });

  it('refuses a config-only PATCH on a legacy Quick Play + series row', () => {
    const row = seriesRow(QP);
    expect(codeOf(() => assertResolvedUpdateTriple(row, {}, 'b'))).toBe(
      QUICK_PLAY_FORBIDS_SERIES_CODE,
    );
  });

  it('lets a legacy Quick Play + series row be re-purposed to Announcements', () => {
    const row = seriesRow(QP);
    expect(() =>
      assertResolvedUpdateTriple(
        row,
        { bindingPurpose: 'game-announcements' },
        'b',
      ),
    ).not.toThrow();
  });

  it('lets a non-series row flip to Quick Play', () => {
    const row = { ...seriesRow('game-announcements'), recurrenceGroupId: null };
    expect(() =>
      assertResolvedUpdateTriple(row, { bindingPurpose: QP }, 'b'),
    ).not.toThrow();
  });
});

describe('assertUpsertTriple — Quick Play on a series row is refused on create (ROK-2450)', () => {
  const opts = (
    bindingPurpose: 'quick-play-announcements' | 'game-announcements',
    recurrenceGroupId: string | null | undefined,
  ) => ({
    guildId: 'g',
    channelId: 'c',
    channelType: 'text' as const,
    bindingPurpose,
    gameId: 7,
    recurrenceGroupId,
  });

  it('refuses a new Quick Play row tied to a series with the edit-path body', () => {
    const err = refusal(() => assertUpsertTriple(opts(QP, 'series-1')));
    expect(err).toBeInstanceOf(BadRequestException);
    const body =
      err instanceof BadRequestException ? err.getResponse() : undefined;
    expect(body).toEqual({
      message: 'Invalid channel binding',
      code: QUICK_PLAY_FORBIDS_SERIES_CODE,
      field: 'bindingPurpose',
      errors: [`bindingPurpose: ${QUICK_PLAY_SERIES_EDIT_ERROR}`],
    });
  });

  it.each([null, undefined])(
    'allows a new non-series Quick Play row (recurrenceGroupId %p)',
    (series) => {
      expect(() => assertUpsertTriple(opts(QP, series))).not.toThrow();
    },
  );

  it('allows a new series Announcements row', () => {
    expect(() =>
      assertUpsertTriple(opts('game-announcements', 'series-1')),
    ).not.toThrow();
  });
});
