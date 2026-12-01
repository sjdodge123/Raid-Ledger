/**
 * ROK-2332: the one SQL test for the `show_activity` opt-out. Every query
 * that hides an opted-out member's activity (Steam interest counts, game
 * activity rollups, similar players, the `GET /users` Steam filters, hub
 * Steam stats) builds its clause here.
 */
import { sql, type SQL } from 'drizzle-orm';

/** The viewer fields the viewer-aware clause needs. */
export interface ShowActivityViewer {
  id: number;
  role?: string | undefined;
}

/**
 * True when the user in `userIdRef` has NOT set `show_activity` to jsonb
 * `false` (no row, or any other value, counts as sharing). `userIdRef` is a
 * literal, table-qualified column written in code (for example
 * `"game_interests"."user_id"` or `v.user_id`), never user input; literal
 * names keep the correlated reference unambiguous inside the subquery.
 *
 * This form applies to every viewer, admins and the member themself
 * included (aggregate counts and lists such as the game page).
 */
export function showActivityVisibleSql(userIdRef: string): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM user_preferences sa_pref
    WHERE sa_pref.user_id = ${sql.raw(userIdRef)}
      AND sa_pref.key = 'show_activity'
      AND sa_pref.value::text = 'false'
  )`;
}

/**
 * Viewer-aware form: admins see everyone (`undefined`, no clause), the
 * viewer always sees their own row, and everyone else is filtered by
 * `showActivityVisibleSql`. With no viewer the plain filter applies.
 */
export function showActivityVisibleToSql(
  userIdRef: string,
  viewer: ShowActivityViewer | undefined,
): SQL | undefined {
  if (viewer?.role === 'admin') return undefined;
  const visible = showActivityVisibleSql(userIdRef);
  if (!viewer) return visible;
  return sql`(${sql.raw(userIdRef)} = ${viewer.id} OR ${visible})`;
}
