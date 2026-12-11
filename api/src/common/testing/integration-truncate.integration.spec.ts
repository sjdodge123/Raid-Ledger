/**
 * Integration contract for the single-statement reset (ROK-2196).
 *
 * `truncateAllTables` runs one DO block that DELETEs every public table with
 * FK triggers off (`session_replication_role = replica`, transaction-local).
 * This pins what that must leave behind: every pooled connection back in
 * `origin` mode, `cron_jobs` untouched (seeded at boot, read by live cron
 * handlers), and every other table empty apart from the re-seeded baseline.
 */
import { count, eq, sql } from 'drizzle-orm';
import * as schema from '../../drizzle/schema';
import { getTestApp, TEST_DB_POOL_MAX, type TestApp } from './test-app';
import { truncateAllTables } from './integration-helpers';
import { buildTruncateSql } from './integration-truncate-sql';
import { nonEmpty } from './narrow';

const SENTINEL_CRON = 'rok-2196:truncate-sentinel';
const REPLICA_LINE =
  "PERFORM set_config('session_replication_role', 'replica', true);";

/**
 * `session_replication_role` as seen by each pooled connection: one parallel
 * read per pool slot fans out over the whole pool, so the connection that ran
 * the DO block is among them.
 */
async function rolesOnEveryPooledConnection(
  testApp: TestApp,
): Promise<string[]> {
  const results = await Promise.all(
    Array.from({ length: TEST_DB_POOL_MAX }, () =>
      testApp.db.execute<{ role: string }>(
        sql`SELECT current_setting('session_replication_role') AS role`,
      ),
    ),
  );
  return results.flatMap((rows) => Array.from(rows, (r) => r.role));
}

async function rowCount(
  testApp: TestApp,
  table: typeof schema.users | typeof schema.games | typeof schema.events,
): Promise<number> {
  const [row] = nonEmpty(
    await testApp.db.select({ n: count() }).from(table),
    'count row',
  );
  return row.n;
}

describe('truncateAllTables single-statement reset (integration)', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await getTestApp();
  });

  afterEach(async () => {
    await testApp.db
      .delete(schema.cronJobs)
      .where(eq(schema.cronJobs.name, SENTINEL_CRON));
    testApp.seed = await truncateAllTables(testApp.db);
  });

  it('leaves every pooled connection with session_replication_role = origin', async () => {
    testApp.seed = await truncateAllTables(testApp.db);
    const roles = await rolesOnEveryPooledConnection(testApp);
    expect(roles).toHaveLength(TEST_DB_POOL_MAX);
    expect(new Set(roles)).toEqual(new Set(['origin']));
  });

  it('leaves every pooled connection in origin when the reset raises after setting replica', async () => {
    // The DO block's last line restores `origin` on success, so only a reset
    // that fails between the two set_config calls shows whether `replica`
    // stays transaction-local (backlog L4361).
    const resetSql = buildTruncateSql();
    expect(resetSql).toContain(REPLICA_LINE);
    const failingSql = resetSql.replace(
      REPLICA_LINE,
      `${REPLICA_LINE}\n  RAISE EXCEPTION 'rok-2196 injected reset failure';`,
    );

    await expect(testApp.db.execute(sql.raw(failingSql))).rejects.toThrow();

    const roles = await rolesOnEveryPooledConnection(testApp);
    expect(roles).toHaveLength(TEST_DB_POOL_MAX);
    expect(new Set(roles)).toEqual(new Set(['origin']));
  });

  it('keeps cron_jobs rows and resets other tables to the seeded baseline', async () => {
    await testApp.db.insert(schema.cronJobs).values({
      name: SENTINEL_CRON,
      source: 'core',
      cronExpression: '0 0 * * *',
    });
    await testApp.db
      .insert(schema.users)
      .values({ discordId: 'rok-2196:extra', username: 'rok2196extra' });
    await testApp.db
      .insert(schema.games)
      .values({ name: 'Extra Game', slug: 'rok-2196-extra-game' });
    expect(await rowCount(testApp, schema.users)).toBeGreaterThanOrEqual(2);

    testApp.seed = await truncateAllTables(testApp.db);

    const sentinel = await testApp.db
      .select({ name: schema.cronJobs.name })
      .from(schema.cronJobs)
      .where(eq(schema.cronJobs.name, SENTINEL_CRON));
    expect(sentinel).toEqual([{ name: SENTINEL_CRON }]);
    const users = await testApp.db
      .select({ username: schema.users.username })
      .from(schema.users);
    expect(users).toEqual([{ username: 'admin' }]);
    const games = await testApp.db
      .select({ slug: schema.games.slug })
      .from(schema.games);
    expect(games).toEqual([{ slug: 'test-game' }]);
    expect(await rowCount(testApp, schema.events)).toBe(0);
  });
});
