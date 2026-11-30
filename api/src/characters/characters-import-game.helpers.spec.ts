/**
 * ROK-2333 — the namespace prefix an import is matched on comes from the
 * character-sync adapter, so core never names a WoW variant itself.
 */
import { NotFoundException } from '@nestjs/common';
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';
import type { CharacterSyncAdapter } from '../plugins/plugin-host/extension-points';
import { resolveGameByVariant } from './characters-import-game.helpers';

type Db = PostgresJsDatabase<typeof schema>;

function buildAdapter(
  resolveNamespacePrefix?: (variant: string) => string | null,
): CharacterSyncAdapter {
  return {
    gameSlugs: ['some-game'],
    resolveGameSlugs: () => ['some-game'],
    fetchProfile: jest.fn(),
    fetchSpecialization: jest.fn(),
    fetchEquipment: jest.fn(),
    ...(resolveNamespacePrefix ? { resolveNamespacePrefix } : {}),
  };
}

/** The rendered WHERE clause of the single games lookup. */
function renderedWhere(mockDb: MockDb): { sql: string; params: unknown[] } {
  const arg: unknown = mockDb.where.mock.calls[0]?.[0];
  if (!(arg instanceof SQL)) throw new Error('where() was not given SQL');
  return new PgDialect().sqlToQuery(arg);
}

describe('resolveGameByVariant (ROK-2333)', () => {
  let mockDb: MockDb;
  let db: Db;

  beforeEach(() => {
    mockDb = createDrizzleMock();
    mockDb.limit.mockResolvedValue([{ id: 7, slug: 'some-game' }]);
    db = mockDb as unknown as Db;
  });

  it("matches the games row on the adapter's namespace prefix", async () => {
    const resolve = jest.fn().mockReturnValue('classic1x');
    await resolveGameByVariant(db, buildAdapter(resolve), 'classic_era');
    expect(resolve).toHaveBeenCalledWith('classic_era');
    const where = renderedWhere(mockDb);
    expect(where.sql).toContain('"api_namespace_prefix" = $');
    expect(where.params).toContain('classic1x');
  });

  it('matches the prefix-less row when the adapter maps to null', async () => {
    await resolveGameByVariant(
      db,
      buildAdapter(() => null),
      'retail',
    );
    expect(renderedWhere(mockDb).sql).toContain(
      '"api_namespace_prefix" is null',
    );
  });

  it('matches the prefix-less row when the adapter has no prefix rule', async () => {
    await resolveGameByVariant(db, buildAdapter(), 'classic_era');
    const where = renderedWhere(mockDb);
    expect(where.sql).toContain('"api_namespace_prefix" is null');
    expect(where.params).not.toContain('classic1x');
  });

  it('throws NotFound when no games row matches', async () => {
    mockDb.limit.mockResolvedValue([]);
    await expect(
      resolveGameByVariant(
        db,
        buildAdapter(() => 'classic1x'),
        'classic_era',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
