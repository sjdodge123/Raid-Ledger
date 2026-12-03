/**
 * ROK-2326 — the convert target's "still running" predicate binds the clock
 * as an ISO string. postgres-js refuses a raw `Date` bound into a `sql`
 * template ("The "string" argument must be of type string … Received an
 * instance of Date"), which 500'd every event convert; the DB-backed tests
 * mock the driver, so this compiles the predicate and checks the params.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { eventStillRunning } from './lfg-convert.helpers';

describe('eventStillRunning (ROK-2326)', () => {
  const now = new Date('2026-12-02T18:00:00.000Z');
  const compiled = new PgDialect().sqlToQuery(eventStillRunning(now));

  it('binds now as an ISO string, never a Date', () => {
    expect(compiled.params).toEqual([now.toISOString()]);
  });

  it('honours extended_until before the scheduled end', () => {
    expect(compiled.sql).toContain(
      'COALESCE("events"."extended_until", upper("events"."duration"))',
    );
  });
});
