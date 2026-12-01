/**
 * ROK-2377 #35: the `show_activity` opt-out on taste profiles.
 *
 * A member who turned activity sharing off keeps their taste dimensions and
 * archetype public, but other members no longer see the activity-derived
 * fields: the intensity metrics and the co-play partners. The owner and
 * admins still see everything. Opted-out members also drop out of other
 * people's similar-players lists (`SHOW_ACTIVITY_SQL_AND`).
 */
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import type { TasteProfileResult } from './queries/taste-profile-queries';

/**
 * SQL `AND` clause dropping rows whose `v.user_id` set `show_activity` to
 * jsonb `false` (same test as `PRIVACY_FILTER` in `igdb-activity.helpers.ts`).
 */
export const SHOW_ACTIVITY_SQL_AND = ` AND NOT EXISTS (
      SELECT 1 FROM user_preferences sa_pref
      WHERE sa_pref.user_id = v.user_id
        AND sa_pref.key = 'show_activity'
        AND sa_pref.value::text = 'false'
    )`;

/** True when the user set `show_activity` to `false`. */
export async function hasOptedOutOfActivity(
  db: PostgresJsDatabase<typeof schema>,
  userId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ value: schema.userPreferences.value })
    .from(schema.userPreferences)
    .where(
      and(
        eq(schema.userPreferences.userId, userId),
        eq(schema.userPreferences.key, 'show_activity'),
      ),
    )
    .limit(1);
  return row?.value === false;
}

/** The profile with its activity-derived fields zeroed (contract shape kept). */
export function redactActivity(
  profile: TasteProfileResult,
): TasteProfileResult {
  return {
    ...profile,
    intensityMetrics: { intensity: 0, focus: 0, breadth: 0, consistency: 0 },
    coPlayPartners: [],
  };
}
