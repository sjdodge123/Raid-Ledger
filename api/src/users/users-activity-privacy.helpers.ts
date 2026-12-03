/**
 * ROK-2332: the `show_activity` opt-out on a member's Steam library,
 * wishlist and hearted-game playtime (operator ruling 2026-11-25: sign-in
 * required, no new flag).
 *
 * Follows the ROK-2377 #35 taste-profile convention: the endpoint keeps its
 * contract shape and the activity-derived data is emptied for every viewer
 * except the owner and admins, rather than answering 403.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../drizzle/schema';
import { hasOptedOutOfActivity } from '../taste-profile/taste-profile-privacy.helpers';

/** The signed-in viewer, as far as the privacy check needs it. */
export interface ActivityViewer {
  id: number;
  role?: string | undefined;
}

/**
 * True when `viewer` must not see the target's activity-derived data: the
 * target set `show_activity` to false and the viewer is neither the target
 * nor an admin.
 */
export async function isActivityHiddenFromViewer(
  db: PostgresJsDatabase<typeof schema>,
  targetUserId: number,
  viewer: ActivityViewer,
): Promise<boolean> {
  if (viewer.role === 'admin' || viewer.id === targetUserId) return false;
  return hasOptedOutOfActivity(db, targetUserId);
}

/** Hearted games with the Steam playtime removed (the hearts stay public). */
export function redactHeartedPlaytime<
  T extends { playtimeSeconds: number | null },
>(rows: T[]): T[] {
  return rows.map((row) => ({ ...row, playtimeSeconds: null }));
}
