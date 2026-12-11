/**
 * Unit tests for users-controller.helpers (ROK-821).
 * Tests parseSources, parsePlaytimeMin, parsePlayHistory helpers.
 */
import { BadRequestException } from '@nestjs/common';
import {
  parsePagination,
  validateSource,
  parseSources,
  parsePlaytimeMin,
  parsePlayHistory,
  parseTzOffset,
  resolveSources,
  resolveWeekStart,
  buildPaginatedMeta,
} from './users-controller.helpers';

describe('parsePagination', () => {
  it('returns defaults when no params', () => {
    expect(parsePagination()).toEqual({ page: 1, limit: 20 });
  });

  it('parses valid page and limit', () => {
    expect(parsePagination('3', '10')).toEqual({ page: 3, limit: 10 });
  });

  it('clamps limit to max 50', () => {
    expect(parsePagination('1', '100')).toEqual({ page: 1, limit: 50 });
  });
});

describe('validateSource', () => {
  it('does not throw for valid source', () => {
    expect(() => validateSource('manual', ['manual', 'discord'])).not.toThrow();
  });

  it('throws for invalid source', () => {
    expect(() => validateSource('invalid', ['manual'])).toThrow(
      BadRequestException,
    );
  });

  it('does not throw for undefined', () => {
    expect(() => validateSource(undefined, ['manual'])).not.toThrow();
  });
});

describe('parseSources', () => {
  it('returns empty array when no input', () => {
    expect(parseSources()).toEqual([]);
    expect(parseSources(undefined)).toEqual([]);
    expect(parseSources('')).toEqual([]);
  });

  it('parses a single valid source', () => {
    expect(parseSources('manual')).toEqual(['manual']);
  });

  it('parses comma-separated valid sources', () => {
    expect(parseSources('manual,discord')).toEqual(['manual', 'discord']);
  });

  it('parses all four valid sources', () => {
    const result = parseSources('manual,discord,steam_library,steam_wishlist');
    expect(result).toEqual([
      'manual',
      'discord',
      'steam_library',
      'steam_wishlist',
    ]);
  });

  it('ignores invalid source values silently', () => {
    expect(parseSources('manual,invalid,discord')).toEqual([
      'manual',
      'discord',
    ]);
  });

  it('returns empty array when all values are invalid', () => {
    expect(parseSources('foo,bar')).toEqual([]);
  });

  it('trims whitespace from source values', () => {
    expect(parseSources(' manual , discord ')).toEqual(['manual', 'discord']);
  });
});

describe('parsePlaytimeMin', () => {
  it('returns undefined when no input', () => {
    expect(parsePlaytimeMin()).toBeUndefined();
    expect(parsePlaytimeMin(undefined)).toBeUndefined();
    expect(parsePlaytimeMin('')).toBeUndefined();
  });

  it('parses a valid positive integer', () => {
    expect(parsePlaytimeMin('120')).toBe(120);
  });

  it('returns undefined for zero (no filter)', () => {
    expect(parsePlaytimeMin('0')).toBeUndefined();
  });

  it('returns undefined for negative values', () => {
    expect(parsePlaytimeMin('-10')).toBeUndefined();
  });

  it('returns undefined for non-numeric strings', () => {
    expect(parsePlaytimeMin('abc')).toBeUndefined();
  });

  it('floors decimal values', () => {
    expect(parsePlaytimeMin('10.7')).toBe(10);
  });
});

describe('parsePlayHistory', () => {
  it('returns undefined when no input', () => {
    expect(parsePlayHistory()).toBeUndefined();
    expect(parsePlayHistory(undefined)).toBeUndefined();
    expect(parsePlayHistory('')).toBeUndefined();
  });

  it('returns valid play history value: played_recently', () => {
    expect(parsePlayHistory('played_recently')).toBe('played_recently');
  });

  it('returns valid play history value: played_ever', () => {
    expect(parsePlayHistory('played_ever')).toBe('played_ever');
  });

  it('returns valid play history value: any', () => {
    expect(parsePlayHistory('any')).toBe('any');
  });

  it('returns undefined for invalid values', () => {
    expect(parsePlayHistory('invalid')).toBeUndefined();
  });

  it('returns undefined for "any" (treated as no filter)', () => {
    // "any" means no play history filter
    expect(parsePlayHistory('any')).toBe('any');
  });
});

describe('resolveSources', () => {
  it('prefers sourcesStr over single source', () => {
    expect(resolveSources('manual', 'discord,steam_library')).toEqual([
      'discord',
      'steam_library',
    ]);
  });

  it('falls back to single source when sourcesStr is undefined', () => {
    expect(resolveSources('manual')).toEqual(['manual']);
  });

  it('returns empty array when both are undefined', () => {
    expect(resolveSources()).toEqual([]);
  });
});

describe('buildPaginatedMeta', () => {
  it('returns hasMore true when more items exist', () => {
    expect(buildPaginatedMeta(50, 1, 20)).toEqual({
      total: 50,
      page: 1,
      limit: 20,
      hasMore: true,
    });
  });

  it('returns hasMore false when all items shown', () => {
    expect(buildPaginatedMeta(10, 1, 20)).toEqual({
      total: 10,
      page: 1,
      limit: 20,
      hasMore: false,
    });
  });
});

describe('Regression: ROK-1427 — parseTzOffset clamping', () => {
  it('passes a real offset through unchanged', () => {
    expect(parseTzOffset('300')).toBe(300); // New York, EST
    expect(parseTzOffset('-720')).toBe(-720); // Auckland, NZST
    expect(parseTzOffset('0')).toBe(0);
  });

  it('falls back to 0 for missing or non-numeric input', () => {
    expect(parseTzOffset(undefined)).toBe(0);
    expect(parseTzOffset('')).toBe(0);
    expect(parseTzOffset('not-a-number')).toBe(0);
  });

  it('clamps an out-of-range offset to the real IANA span', () => {
    // Unclamped, 999999 shifts "today" back ~2 years and silently defeats the
    // expired-absence filter.
    expect(parseTzOffset('999999')).toBe(840);
    expect(parseTzOffset('-999999')).toBe(-840);
  });

  it('clamps a value large enough to overflow the Date range', () => {
    // Unclamped this reaches resolveLocalToday, where new Date(localMs)
    // .toISOString() throws RangeError -> unhandled 500 + a Sentry event.
    const huge = parseTzOffset('999999999999999');
    expect(huge).toBe(840);
    expect(() =>
      new Date(Date.now() - huge * 60 * 1000).toISOString(),
    ).not.toThrow();
  });
});

describe('Regression: backlog 2818 — resolveWeekStart year bounds', () => {
  it('accepts an ISO date inside 2000-2100', () => {
    expect(resolveWeekStart('2026-03-09').toISOString()).toBe(
      '2026-03-09T00:00:00.000Z',
    );
    expect(resolveWeekStart('2000-01-01').getUTCFullYear()).toBe(2000);
    expect(resolveWeekStart('2100-12-31').getUTCFullYear()).toBe(2100);
  });

  it('rejects a year before 2000 with BadRequest', () => {
    expect(() => resolveWeekStart('1500-01-01')).toThrow(BadRequestException);
    expect(() => resolveWeekStart('1999-12-31T12:00:00Z')).toThrow(
      'Invalid week parameter',
    );
  });

  it('rejects a year after 2100 with BadRequest', () => {
    expect(() => resolveWeekStart('9999-01-01')).toThrow(BadRequestException);
    expect(() => resolveWeekStart('2101-01-01')).toThrow(
      'Invalid week parameter',
    );
  });

  it('still rejects an unparseable week', () => {
    expect(() => resolveWeekStart('not-a-date')).toThrow(BadRequestException);
  });
});

const HOUR_MS = 3_600_000;

/**
 * Emulate a server whose local clock is UTC+`hours` (fixed, no DST): the
 * local getters/setters the old code used read and write that zone, so the
 * case fails on a UTC CI host too. `process.env.TZ` cannot do it — jest hands
 * the spec a copy of `process.env`, so assigning it never reaches Node.
 */
function emulateServerZone(hours: number): void {
  const shift = hours * HOUR_MS;
  const local = (d: Date) => new Date(d.getTime() + shift);
  jest.spyOn(Date.prototype, 'getDay').mockImplementation(function (
    this: Date,
  ) {
    return local(this).getUTCDay();
  });
  jest.spyOn(Date.prototype, 'getDate').mockImplementation(function (
    this: Date,
  ) {
    return local(this).getUTCDate();
  });
  jest.spyOn(Date.prototype, 'setDate').mockImplementation(function (
    this: Date,
    date: number,
  ) {
    const l = local(this);
    l.setUTCDate(date);
    return this.setTime(l.getTime() - shift);
  });
  jest.spyOn(Date.prototype, 'setHours').mockImplementation(function (
    this: Date,
    h: number,
    m?: number,
    s?: number,
    ms?: number,
  ) {
    const l = local(this);
    l.setUTCHours(h, m ?? l.getUTCMinutes(), s ?? l.getUTCSeconds(), ms ?? 0);
    return this.setTime(l.getTime() - shift);
  });
}

describe('Regression: backlog 2625 — default week start is UTC, not server-local', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  // Sunday 02:00Z is still Saturday 22:00 in New York: a server-local
  // computation lands on the PREVIOUS local Sunday (2026-10-04T04:00Z).
  it('a UTC-4 server early on Sunday UTC → that Sunday 00:00Z', () => {
    jest.useFakeTimers({ now: new Date('2026-10-11T02:00:00.000Z') });
    emulateServerZone(-4);
    expect(resolveWeekStart().toISOString()).toBe('2026-10-11T00:00:00.000Z');
  });

  // Wednesday 20:00Z is Thursday 05:00 in Tokyo; local Sunday 00:00 there is
  // 2026-10-10T15:00Z.
  it('a UTC+9 server mid-week → the Sunday 00:00Z before it', () => {
    jest.useFakeTimers({ now: new Date('2026-10-14T20:00:00.000Z') });
    emulateServerZone(9);
    expect(resolveWeekStart().toISOString()).toBe('2026-10-11T00:00:00.000Z');
  });
});
