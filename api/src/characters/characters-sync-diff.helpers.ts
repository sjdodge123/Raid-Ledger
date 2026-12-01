/**
 * Pure helpers for the hourly character auto-sync (ROK-2383 #44): when the
 * completed-quests call is due, and whether a built sync update would change
 * anything on the stored row.
 */
import { isDeepStrictEqual } from 'node:util';

/**
 * Quests are re-fetched once the stored payload is this old. 23 h (not 24)
 * so the hourly :10 run that lands just under a day later picks it up,
 * keeping the cadence at once a day instead of drifting to every 25 h.
 */
export const QUEST_SYNC_INTERVAL_MS = 23 * 60 * 60 * 1000;

/** Columns every sync rewrites by design; never a reason to write. */
const SYNC_STAMPS = new Set(['lastSyncedAt', 'updatedAt']);

/** jsonb columns whose payload carries a per-fetch `syncedAt` stamp. */
const STAMPED_JSONB = new Set(['equipment', 'armoryProfessions']);

/**
 * True when the stored `armory_quests` payload is missing, has no parseable
 * `fetchedAt`, or was fetched at least {@link QUEST_SYNC_INTERVAL_MS} ago.
 * @param stored the row's `armoryQuests` jsonb value
 * @param now the run's clock
 */
export function isQuestSyncDue(stored: unknown, now: Date): boolean {
  if (typeof stored !== 'object' || stored === null) return true;
  const fetchedAt: unknown = Reflect.get(stored, 'fetchedAt');
  if (typeof fetchedAt !== 'string') return true;
  const at = Date.parse(fetchedAt);
  if (Number.isNaN(at)) return true;
  return now.getTime() - at >= QUEST_SYNC_INTERVAL_MS;
}

/** JSON round-trip (what a jsonb column stores) with `undefined` → null. */
function asStored(value: unknown): unknown {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as unknown;
}

/** Drop the top-level per-fetch `syncedAt` stamp from a jsonb object. */
function withoutFetchStamp(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== 'syncedAt'),
  );
}

/** Comparable form of one column value. */
function comparable(key: string, value: unknown): unknown {
  const stored = asStored(value);
  return STAMPED_JSONB.has(key) ? withoutFetchStamp(stored) : stored;
}

/**
 * True when writing `fields` would change the stored row. The sync stamps
 * (`lastSyncedAt`, `updatedAt`) and the per-fetch `syncedAt` inside
 * `equipment` / `armoryProfessions` are ignored; jsonb compares by value
 * (key order irrelevant). `armoryQuests.fetchedAt` is NOT ignored: it is the
 * clock the daily quest rule reads, so a fresh quest fetch is always written.
 * A key the stored row lacks counts as a change.
 * @param stored the selected character row
 * @param fields the update built by `buildSyncUpdateFieldsFromSync`
 */
export function hasSyncChanges(
  stored: Record<string, unknown>,
  fields: Record<string, unknown>,
): boolean {
  return Object.entries(fields).some(([key, value]) => {
    if (SYNC_STAMPS.has(key)) return false;
    if (!(key in stored)) return true;
    return !isDeepStrictEqual(
      comparable(key, value),
      comparable(key, stored[key]),
    );
  });
}
