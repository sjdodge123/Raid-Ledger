/**
 * ROK-2411 spec step 11 — write a verified Twitch link for the caller.
 *
 * One transaction: lock the caller's `users` row, refuse when ANOTHER user's
 * row already holds this `twitch_user_id` ('taken', nothing written), else
 * upsert the caller's `(user_id, 'twitch')` row: `handle = login`,
 * `twitch_user_id`, `verified_at = now()`; `announce_opt_in` is kept when
 * the Twitch id is unchanged and reset to false when it changed or the row
 * is new. No catch-and-retry inside the transaction (a failed statement
 * poisons it); a unique violation from a race (the partial unique index on
 * `twitch_user_id`) rolls back whole and maps to 'taken' OUTSIDE it.
 */
import { and, eq, ne, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../../drizzle/schema';
import { isUniqueViolation } from '../../../auth/google-signin/google-signin-errors.helpers';
import type { TwitchIdentity } from './twitch-link-oauth.helpers';

type Db = PostgresJsDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const { userStreamLinks: links, users } = schema;

export type TwitchVerifyWrite = 'ok' | 'taken';

/** Postgres SQLSTATE on the error or its `cause` (drizzle wraps it). */
function sqlStateOf(err: unknown): unknown {
  if (typeof err !== 'object' || err === null) return undefined;
  if ('code' in err && err.code !== undefined) return err.code;
  const cause: unknown = 'cause' in err ? err.cause : undefined;
  if (typeof cause !== 'object' || cause === null) return undefined;
  return 'code' in cause ? cause.code : undefined;
}

/** 23503: the caller's `users` row vanished before the write. */
export function isForeignKeyViolation(err: unknown): boolean {
  return sqlStateOf(err) === '23503';
}

async function heldByAnotherUser(
  tx: Tx,
  userId: number,
  twitchUserId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: links.id })
    .from(links)
    .where(and(eq(links.twitchUserId, twitchUserId), ne(links.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

async function upsertVerified(
  tx: Tx,
  userId: number,
  identity: TwitchIdentity,
): Promise<void> {
  const now = new Date();
  await tx
    .insert(links)
    .values({
      userId,
      platform: 'twitch',
      handle: identity.login,
      twitchUserId: identity.twitchUserId,
      verifiedAt: now,
      announceOptIn: false,
    })
    .onConflictDoUpdate({
      target: [links.userId, links.platform],
      set: {
        handle: identity.login,
        twitchUserId: identity.twitchUserId,
        verifiedAt: now,
        announceOptIn: sql`CASE WHEN ${links.twitchUserId} = ${identity.twitchUserId} THEN ${links.announceOptIn} ELSE false END`,
        updatedAt: now,
      },
    });
}

/** Verify the caller's Twitch link → 'ok', or 'taken' (nothing written). */
export async function verifyTwitchLink(
  db: Db,
  userId: number,
  identity: TwitchIdentity,
): Promise<TwitchVerifyWrite> {
  try {
    return await db.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (await heldByAnotherUser(tx, userId, identity.twitchUserId)) {
        return 'taken';
      }
      await upsertVerified(tx, userId, identity);
      return 'ok';
    });
  } catch (err) {
    if (isUniqueViolation(err)) return 'taken';
    throw err;
  }
}
