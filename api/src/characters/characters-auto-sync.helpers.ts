/**
 * Hourly auto-sync of Armory-linked characters (cron `character-auto-sync`).
 * Moved out of characters-crud.helpers.ts (ROK-2383 #44) when the run learnt
 * to fetch quests once a day and to skip the UPDATE for unchanged rows.
 */
import { eq, and, isNotNull, or } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import type { CharacterSyncAdapter } from '../plugins/plugin-host/extension-points';
import type { ExternalImportPolicy } from '../plugins/plugin-host/character-external-import.types';
import {
  fetchFullProfile,
  buildSyncUpdateFieldsFromSync,
} from './characters-sync.helpers';
import { resolveNsPrefix } from './characters-crud.helpers';
import {
  hasSyncChanges,
  isQuestSyncDue,
  isSyncStampStale,
} from './characters-sync-diff.helpers';

type Db = PostgresJsDatabase<typeof schema>;
type Logger = {
  log: (msg: string) => void;
  warn: (msg: string) => void;
  debug: (msg: string) => void;
};
type FindAdapter = (variant?: string) => CharacterSyncAdapter | undefined;
type Outcome = 'synced' | 'unchanged' | 'failed' | 'skipped';

const c = schema.characters;

/**
 * Exactly the columns the auto-sync reads: the lookup keys, plus every
 * column `buildSyncUpdateFieldsFromSync` can write (for the change check).
 * The user-entered `professions` jsonb and the rest of the row stay unread.
 */
const SYNCABLE_COLUMNS = {
  id: c.id,
  name: c.name,
  realm: c.realm,
  region: c.region,
  gameId: c.gameId,
  gameVariant: c.gameVariant,
  class: c.class,
  spec: c.spec,
  role: c.role,
  itemLevel: c.itemLevel,
  level: c.level,
  race: c.race,
  faction: c.faction,
  profileUrl: c.profileUrl,
  avatarUrl: c.avatarUrl,
  renderUrl: c.renderUrl,
  equipment: c.equipment,
  talents: c.talents,
  armoryProfessions: c.armoryProfessions,
  armoryQuests: c.armoryQuests,
  lastSyncedAt: c.lastSyncedAt,
};

/** One row as {@link findSyncableCharacters} returns it. */
export type SyncableCharacter = Pick<
  typeof c.$inferSelect,
  keyof typeof SYNCABLE_COLUMNS
>;

/**
 * Sync all externally-linked characters.
 * `synced` counts rows refreshed from the source successfully — written, or
 * confirmed already current (no UPDATE); the written/unchanged split is
 * logged. `failed` counts fetch/write errors.
 * @param policy external-import policy: rows it excludes from the bulk sync
 *   are left out entirely (counted neither synced nor failed).
 * @param now the run's clock (decides whether quests are due)
 */
export async function syncAllCharacters(
  db: Db,
  findAdapter: FindAdapter,
  logger: Logger,
  policy: ExternalImportPolicy,
  now: Date = new Date(),
): Promise<{ synced: number; failed: number }> {
  const linked = await findSyncableCharacters(db);
  const tally: Record<Outcome, number> = {
    synced: 0,
    unchanged: 0,
    failed: 0,
    skipped: 0,
  };
  for (const char of linked) {
    if (!policy.includeInBulkSync(char.gameVariant)) continue;
    tally[await syncSingleCharacter(db, char, findAdapter, logger, now)]++;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (tally.unchanged > 0) {
    logger.log(
      `Auto-sync: ${tally.synced} written, ${tally.unchanged} unchanged (no write)`,
    );
  }
  return { synced: tally.synced + tally.unchanged, failed: tally.failed };
}

/** Armory-linked rows the hourly sync may refresh. */
async function findSyncableCharacters(db: Db): Promise<SyncableCharacter[]> {
  return db
    .select(SYNCABLE_COLUMNS)
    .from(c)
    .where(
      and(
        isNotNull(c.region),
        // ROK-1722: Armory-linked rows only (game_variant set). A manual
        // realmless row keeps game_variant NULL and stays out; an imported
        // one (realm NULL, ruleset set) syncs by region + name.
        isNotNull(c.gameVariant),
        or(isNotNull(c.realm), isNotNull(c.ruleset)),
      ),
    );
}

/** Sync a single external character; a throw is logged and counted failed. */
async function syncSingleCharacter(
  db: Db,
  char: SyncableCharacter,
  findAdapter: FindAdapter,
  logger: Logger,
  now: Date,
): Promise<Outcome> {
  try {
    return await performCharacterSync(db, char, findAdapter, logger, now);
  } catch (err) {
    logger.warn(
      `Auto-sync failed for character ${char.id} (${char.name}): ${err}`,
    );
    return 'failed';
  }
}

/** Fetch, then write only when something the sync owns has changed. */
async function performCharacterSync(
  db: Db,
  char: SyncableCharacter,
  findAdapter: FindAdapter,
  logger: Logger,
  now: Date,
): Promise<Outcome> {
  const adapter = findAdapter(char.gameVariant ?? undefined);
  const region = char.region;
  if (!adapter || !region) {
    logger.debug(
      `No adapter for character ${char.id} (gameId: ${char.gameId}), skipping`,
    );
    return 'skipped';
  }
  const fields = await fetchSyncFields(db, char, adapter, region, now);
  if (hasSyncChanges(char, fields)) {
    await db.update(c).set(fields).where(eq(c.id, char.id));
    return 'synced';
  }
  await stampIfStale(db, char, now);
  return 'unchanged';
}

/**
 * Heartbeat for an unchanged row (ROK-2383): once its `lastSyncedAt` is a
 * day old (or null), write only the two stamp columns so "Updated X ago"
 * stays within a day. A fresh stamp → no write at all.
 */
async function stampIfStale(
  db: Db,
  char: SyncableCharacter,
  now: Date,
): Promise<void> {
  if (!isSyncStampStale(char.lastSyncedAt, now)) return;
  await db
    .update(c)
    .set({ lastSyncedAt: now, updatedAt: now })
    .where(eq(c.id, char.id));
}

/**
 * Build the update from a fresh profile. The completed-quests call runs only
 * when the stored quests are a day old (ROK-2383); when skipped the update
 * carries no `armoryQuests` key, so the stored value is left alone.
 */
async function fetchSyncFields(
  db: Db,
  char: SyncableCharacter,
  adapter: CharacterSyncAdapter,
  region: string,
  now: Date,
): Promise<Record<string, unknown>> {
  const nsPrefix = await resolveNsPrefix(db, char.gameId);
  const fetched = await fetchFullProfile(
    adapter,
    char.name,
    char.realm,
    region,
    nsPrefix,
    { quests: isQuestSyncDue(char.armoryQuests, now) },
  );
  return buildSyncUpdateFieldsFromSync(fetched.profile, fetched);
}
