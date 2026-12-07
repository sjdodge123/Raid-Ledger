/**
 * ROK-2416 — `isUniqueViolation` reads the SQLSTATE through the shared
 * `pgErrorCode` helper; it still matches a raw postgres-js error and a
 * Drizzle-wrapped one, and nothing else.
 */
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { isUniqueViolation } from './google-signin-errors.helpers';

function rawPgError(code: string): Error {
  return Object.assign(new Error(`pg error ${code}`), { code });
}

function wrapped(code: string): DrizzleQueryError {
  return new DrizzleQueryError('insert 1', [], rawPgError(code));
}

describe('isUniqueViolation (ROK-2416)', () => {
  it.each([
    ['raw 23505', rawPgError('23505'), true],
    ['wrapped 23505', wrapped('23505'), true],
    ['plain object cause 23505', { cause: { code: '23505' } }, true],
    ['raw 23503', rawPgError('23503'), false],
    ['wrapped 23503', wrapped('23503'), false],
    ['no code', new Error('boom'), false],
    ['null', null, false],
    ['string', '23505', false],
  ])('%s → %p', (_label, err, expected) => {
    expect(isUniqueViolation(err)).toBe(expected);
  });
});
