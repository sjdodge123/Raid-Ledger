/**
 * ROK-2453 — `/event create` and `/bind event:` game autocomplete leaves out
 * admin-hidden and banned games (both refuse them), while `/playing` and a
 * plain `/bind` channel bind keep the unfiltered list (the command-level
 * branch is pinned in bind.command.rok599.misc.spec.ts). Row order and real-SQL matching are proven in
 * bind.autocomplete.integration.spec.ts; here we pin the WHERE clause.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  autocompleteGames,
  autocompleteVisibleGames,
} from './bind.autocomplete';

function dbReturning(rows: Array<{ id: number; name: string }>): {
  db: never;
  where: jest.Mock;
} {
  const orderBy = jest.fn().mockReturnValue({
    limit: jest.fn().mockResolvedValue(rows),
  });
  const where = jest.fn().mockReturnValue({ orderBy });
  const db = {
    select: jest.fn().mockReturnValue({
      from: jest.fn().mockReturnValue({ where }),
    }),
  };
  return { db: db as never, where };
}

/** The SQL text the mocked `.where(...)` was called with. */
function whereSql(where: jest.Mock): string {
  const [arg] = where.mock.calls[0] as [SQL];
  return new PgDialect().sqlToQuery(arg).sql;
}

describe('autocompleteVisibleGames (ROK-2453)', () => {
  it('filters out hidden and banned games', async () => {
    const { db, where } = dbReturning([{ id: 1, name: 'Valheim' }]);

    await autocompleteVisibleGames(db, 'val');

    const sql = whereSql(where);
    expect(sql).toContain('"hidden" = $');
    expect(sql).toContain('"banned" = $');
  });

  it('keeps the game NAME as the option value', async () => {
    const { db } = dbReturning([{ id: 7, name: 'Valheim' }]);

    expect(await autocompleteVisibleGames(db, 'val')).toEqual([
      { name: 'Valheim', value: 'Valheim' },
    ]);
  });
});

describe('autocompleteGames (/playing) stays unfiltered', () => {
  it('does not filter on hidden or banned', async () => {
    const { db, where } = dbReturning([{ id: 1, name: 'Valheim' }]);

    await autocompleteGames(db, 'val');

    const sql = whereSql(where);
    expect(sql).not.toContain('"hidden"');
    expect(sql).not.toContain('"banned"');
  });
});
