/**
 * ROK-2433 — the refused-arm fallback (`rearmOnLiveCount`) pins its stamp to
 * the `updated_at` it RE-READ, not to nothing and not to the stale snapshot.
 *
 * Unit-level wiring guard: the db is a scripted fake, the cap loaders are
 * mocked. The integration spec drives `armIfBelowTarget` directly, so it stays
 * green if the fallback stops passing the re-read `updated_at` through; this
 * spec goes through `evaluateNominationTarget` -> `armNominationTarget` ->
 * `rearmOnLiveCount` and fails on exactly that revert.
 */
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { evaluateNominationTarget } from './nomination-target.helpers';
import {
  loadEffectiveNominationCap,
  loadEffectiveNominationCapById,
} from '../lineups-nomination-cap.helpers';
import type * as schema from '../../drizzle/schema';

jest.mock('../lineups-nomination-cap.helpers', () => ({
  loadEffectiveNominationCap: jest.fn(),
  loadEffectiveNominationCapById: jest.fn(),
}));

type LineupRow = typeof schema.communityLineups.$inferSelect;

const SNAPSHOT_UPDATED_AT = new Date('2026-12-08T10:00:00.000Z');
const REREAD_UPDATED_AT = new Date('2026-12-08T10:00:05.123Z');

/**
 * Scripted fake: the first stamp UPDATE is refused (`[]`, an `updated_at`
 * bump landed after the snapshot), later ones succeed. Each SELECT answers the
 * next scripted result in order.
 */
function scriptedDb(selects: unknown[][]): {
  db: never;
  wheres: (SQL | undefined)[];
} {
  const wheres: (SQL | undefined)[] = [];
  const queue = [...selects];
  const db = {
    update: () => ({
      set: () => ({
        where: (cond: SQL | undefined) => {
          const refused = wheres.length === 0;
          wheres.push(cond);
          return {
            returning: () => Promise.resolve(refused ? [] : [{ id: 1 }]),
          };
        },
      }),
    }),
    select: () => ({
      from: () => ({ where: () => Promise.resolve(queue.shift() ?? []) }),
    }),
  } as never;
  return { db, wheres };
}

/** Render a recorded WHERE to SQL text + params; a missing one fails loudly. */
function renderWhere(cond: SQL | undefined): {
  sql: string;
  params: unknown[];
} {
  if (!cond) throw new Error('expected a recorded WHERE condition');
  return new PgDialect().sqlToQuery(cond);
}

describe('refused arm fallback is pinned to the re-read updated_at (ROK-2433)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (loadEffectiveNominationCap as jest.Mock).mockResolvedValue(20);
    (loadEffectiveNominationCapById as jest.Mock).mockResolvedValue(20);
  });

  it('pins the fallback stamp to the updated_at its select returned', async () => {
    const entries = Array.from({ length: 8 }, (_, id) => ({ id }));
    const { db, wheres } = scriptedDb([
      [{ updatedAt: REREAD_UPDATED_AT }], // rearmOnLiveCount's re-read
      entries, // armIfBelowTarget's live recount: 8/20 = 40% < 75%
    ]);
    const lineup = {
      id: 1,
      nominationTargetPct: 75,
      nominationTargetDisarmedAt: null,
      nominationTargetBelowSeenAt: null,
      updatedAt: SNAPSHOT_UPDATED_AT,
    } as LineupRow;

    await evaluateNominationTarget(db, lineup, 8, 1);

    // Two stamp attempts: the refused snapshot-pinned one, then the fallback.
    expect(wheres).toHaveLength(2);
    expect(renderWhere(wheres[0]).params).toContain(
      SNAPSHOT_UPDATED_AT.toISOString(),
    );
    const fallback = renderWhere(wheres[1]);
    expect(fallback.sql).toContain(`date_trunc('milliseconds'`);
    expect(fallback.params).toContain(REREAD_UPDATED_AT.toISOString());
    expect(fallback.params).not.toContain(SNAPSHOT_UPDATED_AT.toISOString());
  });
});
