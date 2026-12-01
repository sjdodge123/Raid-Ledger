import { and, inArray, isNotNull, lt } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';

/**
 * ROK-2391 (security scan finding 47): bell-visible notifications carry no
 * `expiresAt`, so read rows piled up forever. The daily cleanup cron now
 * purges READ rows whose `read_at` is older than this; unread rows of any
 * age are kept.
 */
export const READ_NOTIFICATION_RETENTION_DAYS = 90;

/** Rows per DELETE statement, so the purge never holds a long lock. */
export const READ_NOTIFICATION_PURGE_BATCH = 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant before which a read notification is purged. */
export function readRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - READ_NOTIFICATION_RETENTION_DAYS * DAY_MS);
}

/** Delete one bounded batch of read rows read before `cutoff`. */
async function deleteReadBatch(
  db: PostgresJsDatabase<typeof schema>,
  cutoff: Date,
): Promise<number> {
  const n = schema.notifications;
  const batchIds = db
    .select({ id: n.id })
    .from(n)
    .where(and(isNotNull(n.readAt), lt(n.readAt, cutoff)))
    .limit(READ_NOTIFICATION_PURGE_BATCH);
  const deleted = await db
    .delete(n)
    .where(inArray(n.id, batchIds))
    .returning({ id: n.id });
  return deleted.length;
}

/**
 * Purge read notifications older than the retention window in batches of
 * {@link READ_NOTIFICATION_PURGE_BATCH}, looping until a short batch.
 *
 * @returns the number of rows deleted.
 */
export async function purgeOldReadNotifications(
  db: PostgresJsDatabase<typeof schema>,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = readRetentionCutoff(now);
  let total = 0;
  for (;;) {
    const deleted = await deleteReadBatch(db, cutoff);
    total += deleted;
    if (deleted < READ_NOTIFICATION_PURGE_BATCH) return total;
  }
}
