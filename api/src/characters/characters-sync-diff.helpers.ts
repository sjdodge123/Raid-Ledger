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

/**
 * An unchanged row still gets a stamp-only `lastSyncedAt` write once its
 * stamp is this old, so the "Updated X ago" badge stays within a day.
 * 23 h for the same cadence reason as {@link QUEST_SYNC_INTERVAL_MS}.
 */
export const SYNC_HEARTBEAT_INTERVAL_MS = 23 * 60 * 60 * 1000;

/** True when `at` is in the future or at least `intervalMs` before `now`. */
function isOlderThan(at: number, now: Date, intervalMs: number): boolean {
  if (at > now.getTime()) return true; // clock skew / seeded data
  return now.getTime() - at >= intervalMs;
}

/**
 * True when an unchanged row's `lastSyncedAt` is missing, in the future, or
 * at least {@link SYNC_HEARTBEAT_INTERVAL_MS} old (ROK-2383 heartbeat).
 * @param lastSyncedAt the row's stored stamp
 * @param now the run's clock
 */
export function isSyncStampStale(
  lastSyncedAt: Date | null,
  now: Date,
): boolean {
  if (lastSyncedAt === null) return true;
  return isOlderThan(lastSyncedAt.getTime(), now, SYNC_HEARTBEAT_INTERVAL_MS);
}

/** Columns every sync rewrites by design; never a reason to write. */
const SYNC_STAMPS = new Set(['lastSyncedAt', 'updatedAt']);

/** jsonb columns whose payload carries a per-fetch `syncedAt` stamp. */
const STAMPED_JSONB = new Set(['equipment', 'armoryProfessions']);

/**
 * True when the stored `armory_quests` payload is missing, has no parseable
 * `fetchedAt`, was fetched at least {@link QUEST_SYNC_INTERVAL_MS} ago, or
 * carries a future `fetchedAt` (clock skew must not suppress the refresh).
 * @param stored the row's `armoryQuests` jsonb value
 * @param now the run's clock
 */
export function isQuestSyncDue(stored: unknown, now: Date): boolean {
  if (typeof stored !== 'object' || stored === null) return true;
  const fetchedAt: unknown = Reflect.get(stored, 'fetchedAt');
  if (typeof fetchedAt !== 'string') return true;
  const at = Date.parse(fetchedAt);
  if (Number.isNaN(at)) return true;
  return isOlderThan(at, now, QUEST_SYNC_INTERVAL_MS);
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
