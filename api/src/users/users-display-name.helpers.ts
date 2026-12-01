/**
 * Display-name availability query (ROK-219). Extracted from
 * users.service.ts for file size compliance (ROK-2332).
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { and, ilike, ne, sql } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import { escapeLikePattern } from '../common/search.util';
import { defined } from '../common/defined.helpers';

/** True when no other user has `displayName` (case-insensitive). */
export async function isDisplayNameAvailable(
  db: PostgresJsDatabase<typeof schema>,
  displayName: string,
  excludeUserId?: number,
): Promise<boolean> {
  const pattern = escapeLikePattern(displayName);
  const conditions = excludeUserId
    ? and(
        ilike(schema.users.displayName, pattern),
        ne(schema.users.id, excludeUserId),
      )
    : ilike(schema.users.displayName, pattern);
  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.users)
    .where(conditions);
  return Number(defined(result, 'display name count row').count) === 0;
}
