/**
 * aggregateRollups batching (ROK-2437 Codex P2): an explicit `since` keeps the
 * single-window path; only the watermark-derived cutoff is batched, starting
 * at the earliest dirty session so an ancient watermark makes no empty batch.
 * The SQL itself is covered by the rollup integration specs.
 */
import type { Logger } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import { aggregateRollups } from './game-activity-rollup.helpers';
import { resolveRollupSince } from './game-activity-rollup-watermark.helpers';

jest.mock('./game-activity-rollup-watermark.helpers', () => ({
  ...jest.requireActual<object>('./game-activity-rollup-watermark.helpers'),
  resolveRollupSince: jest.fn(),
}));

const DAY = 24 * 60 * 60 * 1000;
const PERIOD_COUNT = 3;
const resolveSince = resolveRollupSince as jest.MockedFunction<
  typeof resolveRollupSince
>;

/** Chainable `select…from…where` stub resolving to `rows`. */
function chain(
  rows: unknown[],
): () => { from: () => { where: () => Promise<unknown[]> } } {
  return () => ({ from: () => ({ where: () => Promise.resolve(rows) }) });
}

/** Fake db: one dirty game, the given earliest session end, no rows written. */
function fakeDb(earliest: Date | null) {
  const db = {
    selectDistinct: jest.fn(chain([{ gameId: 7 }])),
    select: jest.fn(chain([{ earliest }])),
    execute: jest.fn(() => Promise.resolve([])),
  };
  return {
    db,
    asDb: db as unknown as PostgresJsDatabase<typeof schema>,
  };
}

/** Logger whose `log` line reports the batch count. */
function fakeLogger(): { logger: Logger; log: jest.Mock } {
  const log = jest.fn();
  const logger = { log, warn: jest.fn() } as unknown as Logger;
  return { logger, log };
}

describe('aggregateRollups — catch-up batching', () => {
  beforeEach(() => resolveSince.mockReset());

  it('runs one window (3 statements) for an explicit all-history since', async () => {
    const { db, asDb } = fakeDb(new Date(Date.now() - 400 * DAY));
    const { logger, log } = fakeLogger();

    await aggregateRollups(asDb, logger, undefined, new Date(0));

    expect(db.execute).toHaveBeenCalledTimes(PERIOD_COUNT);
    expect(resolveSince).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      'Recomputed 0 rollup row(s) across 1 game(s)',
    );
  });

  it('batches the watermark cutoff in 7-day windows', async () => {
    const cutoff = new Date(Date.now() - 20 * DAY);
    resolveSince.mockResolvedValue(cutoff);
    const { db, asDb } = fakeDb(cutoff);
    const { logger, log } = fakeLogger();

    await aggregateRollups(asDb, logger);

    expect(db.execute).toHaveBeenCalledTimes(3 * PERIOD_COUNT);
    expect(log).toHaveBeenCalledWith(
      'Recomputed 0 rollup row(s) across 1 game(s) in 3 catch-up batch(es)',
    );
  });

  it('starts batching at the earliest dirty session, not an ancient watermark', async () => {
    resolveSince.mockResolvedValue(new Date(Date.now() - 730 * DAY));
    const { db, asDb } = fakeDb(new Date(Date.now() - 10 * DAY));
    const { logger, log } = fakeLogger();

    await aggregateRollups(asDb, logger);

    expect(db.execute).toHaveBeenCalledTimes(2 * PERIOD_COUNT);
    expect(log).toHaveBeenCalledWith(
      'Recomputed 0 rollup row(s) across 1 game(s) in 2 catch-up batch(es)',
    );
  });
});
