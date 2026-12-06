/**
 * ROK-2411 — writes on the verified half of a Twitch stream link that are
 * shared by the Unlink route, the OAuth flow and ROK-2412.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../../drizzle/schema';
import { userStreamLinks } from '../../../drizzle/schema';

/**
 * Unlink: clear `twitch_user_id` and `verified_at` and turn the announce
 * opt-in off, keeping `handle` as a typed link. One statement; no row (or an
 * already-unverified row) is a no-op, so the call is idempotent.
 */
export async function clearTwitchVerification(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
): Promise<void> {
  await db
    .update(userStreamLinks)
    .set({
      twitchUserId: null,
      verifiedAt: null,
      announceOptIn: false,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(userStreamLinks.userId, userId),
        eq(userStreamLinks.platform, 'twitch'),
      ),
    );
}
