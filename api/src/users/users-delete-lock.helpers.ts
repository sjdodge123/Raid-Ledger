/**
 * Lock order for deleting a user (deadlock seen in CI run 47049578255).
 *
 * `deleteUser` bumps the token version before its transaction, so the user's
 * signed-in SPA gets a 401 and refreshes WHILE the delete runs. A rotation
 * takes the family advisory lock, row-locks the presented refresh row
 * (`consumeRow`) and only then inserts the child, whose FK check takes
 * FOR KEY SHARE on the users row. The delete used to take FOR UPDATE on the
 * users row first (`selectUserScreenshotPaths`) and then delete the refresh
 * rows: rotation holds refresh row → wants users row, delete holds users row →
 * wants refresh row → `deadlock detected`, and the delete could be the victim.
 *
 * Fix — take, as the transaction's first statements:
 * 1. FOR NO KEY UPDATE on the users row. It does not conflict with the
 *    rotation's FOR KEY SHARE, and it puts the users row before the family
 *    locks — the same order as `revokeAllAndBumpTx` (bump, then families), so
 *    a concurrent password change cannot invert with this either.
 * 2. Every live refresh family's advisory lock (`lockUserFamilies`). An
 *    in-flight rotation finishes and commits first (its child is then deleted
 *    here); a later one waits on the family lock before it locks any row, and
 *    after the delete commits finds no row to consume → 401.
 * The FOR UPDATE that `selectUserScreenshotPaths` takes next upgrades the lock
 * (ROK-1313 still needs it to block new feedback inserts).
 */
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { lockUserFamilies } from '../auth/refresh/refresh-rotation.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/** Lock the user row (no-key) and then its refresh families. Call first in the delete transaction. */
export async function lockUserForDelete(tx: Db, userId: number): Promise<void> {
  await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .for('no key update');
  await lockUserFamilies(tx, userId);
}
