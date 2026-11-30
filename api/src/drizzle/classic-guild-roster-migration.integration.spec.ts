/**
 * ROK-2266 AC15 — the Classic guild roster migration (`*_classic_guild_roster`).
 *
 * It adds `guild_members.realm_slug`, the realmed unique
 * `idx_guilds_realmed_slug`, the matcher index
 * `idx_guild_members_guild_realm_name` and the `unavailable` roster status.
 *
 * Operator hard constraint (AC13d): nothing may change Forever guild data.
 * Forever hubs are realm-less, so the "applies on Forever rows" case seeds a
 * realm-less hub + members, rewinds the schema to before this migration,
 * runs the migration's own SQL (split the way the migrator splits it) and
 * proves every Forever column — `updated_at` included — is unchanged and the
 * new member `realm_slug` is NULL. That case runs in a rolled-back
 * transaction (Postgres DDL is transactional), so nothing leaks.
 *
 * The file is found by its name, not its number: the Lead renumbers
 * migrations at push time when another branch lands first.
 */
import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { sql, TransactionRollbackError } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables } from '../common/testing/integration-helpers';
import { nonEmpty } from '../common/testing/narrow';
import * as schema from './schema';

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const MIGRATION_RE = /^\d{4}_classic_guild_roster\.sql$/;
const STATUS_CHECK = 'guilds_blizzard_roster_status_check';
const REALMED_UNIQUE = 'idx_guilds_realmed_slug';
const MEMBER_INDEX = 'idx_guild_members_guild_realm_name';

type Tx = Parameters<Parameters<TestApp['db']['transaction']>[0]>[0];
type JsonRow = { row: Record<string, unknown> };

let testApp: TestApp;

beforeAll(async () => {
  testApp = await getTestApp();
});

afterEach(async () => {
  testApp.seed = await truncateAllTables(testApp.db);
});

/** The migration's statements, split on drizzle's statement-breakpoint. */
function migrationStatements(): string[] {
  const file = readdirSync(MIGRATIONS_DIR).find((f) => MIGRATION_RE.test(f));
  if (!file) throw new Error('no *_classic_guild_roster.sql migration');
  return readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Runs fn in a transaction, rolls it back and returns fn's result. */
async function inRolledBackTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const box: { value?: T; done: boolean } = { done: false };
  try {
    await testApp.db.transaction(async (tx) => {
      box.value = await fn(tx);
      box.done = true;
      tx.rollback();
    });
  } catch (err) {
    if (!(err instanceof TransactionRollbackError)) throw err;
  }
  if (!box.done || box.value === undefined) {
    throw new Error('transaction body did not complete');
  }
  return box.value;
}

/** The PG error drizzle wraps (SQLSTATE + constraint live on `.cause`). */
function pgError(code: string, constraint: string) {
  return {
    cause: expect.objectContaining({ code, constraint_name: constraint }),
  };
}

/** A `wow_guild` hub; realm-less (Forever) unless realm + slug are given. */
async function insertGuild(
  db: Tx | TestApp['db'],
  opts: { name: string; region?: string; realm?: string; slug?: string },
): Promise<number> {
  const [g] = nonEmpty(
    await db
      .insert(schema.guilds)
      .values({
        gameId: testApp.seed.game.id,
        kind: 'wow_guild',
        region: opts.region ?? 'us',
        name: opts.name,
        nameKey: opts.name.toLowerCase(),
        source: 'blizzard',
        realmSlug: opts.realm ?? null,
        guildSlug: opts.slug ?? null,
      })
      .returning({ id: schema.guilds.id }),
    `guild ${opts.name}`,
  );
  return g.id;
}

/** A Forever hub as the Forever sync leaves it: realm-less, synced, members. */
async function seedForeverHub(tx: Tx): Promise<number> {
  const guildId = await insertGuild(tx, { name: 'Forever Kin' });
  await tx
    .update(schema.guilds)
    .set({
      guildSlug: 'forever-kin',
      blizzardGuildId: 4242,
      blizzardRosterStatus: 'skipped_empty',
      blizzardRosterSyncedAt: new Date('2026-11-01T00:00:00Z'),
    })
    .where(sql`${schema.guilds.id} = ${guildId}`);
  await tx.insert(schema.guildMembers).values([
    {
      guildId,
      characterName: 'Aria',
      source: 'blizzard',
      blizzardCharacterId: 77,
      level: 60,
      rankIndex: 0,
    },
    { guildId, characterName: 'Bram', source: 'addon_import', guid: 'G-1' },
  ]);
  return guildId;
}

/** Rewinds the schema to before the migration (no Forever data touched). */
async function rewindMigration(tx: Tx): Promise<void> {
  await tx.execute(sql.raw(`DROP INDEX "${REALMED_UNIQUE}"`));
  await tx.execute(sql.raw(`DROP INDEX "${MEMBER_INDEX}"`));
  await tx.execute(sql`ALTER TABLE "guild_members" DROP COLUMN "realm_slug"`);
  await tx.execute(
    sql.raw(`ALTER TABLE "guilds" DROP CONSTRAINT "${STATUS_CHECK}"`),
  );
  await tx.execute(
    sql.raw(
      `ALTER TABLE "guilds" ADD CONSTRAINT "${STATUS_CHECK}" CHECK ("guilds"."blizzard_roster_status" IS NULL OR "guilds"."blizzard_roster_status" IN ('ok', 'not_found', 'error', 'skipped_empty'))`,
    ),
  );
}

/** Every column of the guild row and its members, as JSON (ordered by id). */
async function snapshot(tx: Tx, guildId: number) {
  const guild = await tx.execute<JsonRow>(
    sql`SELECT to_jsonb(g) AS row FROM guilds g WHERE g.id = ${guildId}`,
  );
  const members = await tx.execute<JsonRow>(
    sql`SELECT to_jsonb(m) AS row FROM guild_members m
        WHERE m.guild_id = ${guildId} ORDER BY m.id`,
  );
  return {
    guild: [...guild].map((r) => r.row),
    members: [...members].map((r) => r.row),
  };
}

/** Drops the migration's new key so pre/post member rows compare 1:1. */
function withoutRealm(rows: Record<string, unknown>[]) {
  return rows.map((row) =>
    Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'realm_slug')),
  );
}

describe('classic guild roster migration — schema shape', () => {
  it('adds a nullable varchar(100) guild_members.realm_slug', async () => {
    const rows = await testApp.db.execute<{
      dataType: string;
      maxLength: number | null;
      nullable: string;
    }>(sql`
      SELECT data_type AS "dataType", character_maximum_length AS "maxLength",
             is_nullable AS "nullable"
      FROM information_schema.columns
      WHERE table_name = 'guild_members' AND column_name = 'realm_slug'`);
    expect([...rows]).toEqual([
      { dataType: 'character varying', maxLength: 100, nullable: 'YES' },
    ]);
  });

  it('creates both partial indexes with realm-scoped predicates', async () => {
    const rows = await testApp.db.execute<{ name: string; def: string }>(sql`
      SELECT indexname AS name, indexdef AS def FROM pg_indexes
      WHERE indexname IN (${REALMED_UNIQUE}, ${MEMBER_INDEX})
      ORDER BY indexname`);
    const defs = Object.fromEntries([...rows].map((r) => [r.name, r.def]));
    expect(defs[REALMED_UNIQUE]).toMatch(/^CREATE UNIQUE INDEX/);
    expect(defs[REALMED_UNIQUE]).toMatch(
      /\(game_id, region, realm_slug, guild_slug\) WHERE \(\(realm_slug IS NOT NULL\) AND \(\(kind\)::text = 'wow_guild'::text\)\)/,
    );
    expect(defs[MEMBER_INDEX]).toMatch(
      /\(guild_id, realm_slug, lower\(\(character_name\)::text\)\) WHERE \(realm_slug IS NOT NULL\)/,
    );
  });
});

describe('classic guild roster migration — Forever rows (AC13d)', () => {
  it('applies on a DB holding Forever rows and leaves them unchanged', async () => {
    const { before, after } = await inRolledBackTx(async (tx) => {
      const guildId = await seedForeverHub(tx);
      await rewindMigration(tx);
      const pre = await snapshot(tx, guildId);
      for (const statement of migrationStatements()) {
        await tx.execute(sql.raw(statement));
      }
      return { before: pre, after: await snapshot(tx, guildId) };
    });
    expect(before.guild).toHaveLength(1);
    expect(before.members).toHaveLength(2);
    expect(after.guild).toEqual(before.guild);
    expect(withoutRealm(after.members)).toEqual(before.members);
    expect(after.members.map((m) => m.realm_slug)).toEqual([null, null]);
  });

  it('keeps realm-less inserts working with member realm_slug NULL', async () => {
    const guildId = await insertGuild(testApp.db, { name: 'Forever Kin' });
    const [m] = nonEmpty(
      await testApp.db
        .insert(schema.guildMembers)
        .values({ guildId, characterName: 'Aria', source: 'blizzard' })
        .returning({ realmSlug: schema.guildMembers.realmSlug }),
      'member',
    );
    expect(m.realmSlug).toBeNull();
  });
});

describe('classic guild roster migration — realmed unique key', () => {
  const key = { realm: 'dream-scythe', slug: 'my-guild' };

  it('rejects a second realmed guild with the same key', async () => {
    await insertGuild(testApp.db, { name: 'My Guild', ...key });
    await expect(
      insertGuild(testApp.db, { name: 'My Guild Two', ...key }),
    ).rejects.toMatchObject(pgError('23505', REALMED_UNIQUE));
  });

  it('allows the same slug on another realm or region', async () => {
    await insertGuild(testApp.db, { name: 'My Guild', ...key });
    await insertGuild(testApp.db, {
      name: 'My Guild',
      realm: 'nightslayer',
      slug: key.slug,
    });
    await insertGuild(testApp.db, { name: 'My Guild', region: 'eu', ...key });
    const rows = await testApp.db.select().from(schema.guilds);
    expect(rows).toHaveLength(3);
  });

  it('does not collide with a realm-less (Forever) hub of the same name', async () => {
    await insertGuild(testApp.db, { name: 'My Guild' });
    await insertGuild(testApp.db, { name: 'My Guild', ...key });
    const rows = await testApp.db.select().from(schema.guilds);
    expect(rows).toHaveLength(2);
  });
});

describe('classic guild roster migration — unavailable status', () => {
  it('accepts unavailable', async () => {
    const guildId = await insertGuild(testApp.db, {
      name: 'Refused',
      realm: 'r1',
      slug: 'refused',
    });
    await testApp.db
      .update(schema.guilds)
      .set({ blizzardRosterStatus: 'unavailable' })
      .where(sql`${schema.guilds.id} = ${guildId}`);
    const [g] = nonEmpty(
      await testApp.db
        .select({ status: schema.guilds.blizzardRosterStatus })
        .from(schema.guilds),
      'guild',
    );
    expect(g.status).toBe('unavailable');
  });

  it('still rejects an unknown status', async () => {
    const guildId = await insertGuild(testApp.db, { name: 'Bogus' });
    await expect(
      testApp.db.execute(
        sql`UPDATE guilds SET blizzard_roster_status = 'bogus' WHERE id = ${guildId}`,
      ),
    ).rejects.toMatchObject(pgError('23514', STATUS_CHECK));
  });
});
