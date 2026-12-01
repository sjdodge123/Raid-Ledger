/**
 * ROK-2332: the `GET /users?gameId=…` filters that read a member's Steam
 * data (the `steam_library` / `steam_wishlist` sources, `playtimeMin`,
 * `playHistory`) need a signed-in member and leave out members whose
 * `show_activity` is off. Admins see everyone; the viewer always sees
 * themself. Without those filters the player list is unchanged.
 */
import type { SQL } from 'drizzle-orm';
import {
  showActivityVisibleToSql,
  type ShowActivityViewer,
} from './show-activity-sql.helpers';

/** Interest sources that come from a member's Steam account. */
export const STEAM_ACTIVITY_SOURCES: readonly string[] = [
  'steam_library',
  'steam_wishlist',
];

/** The game-interest filters of `GET /users`, as parsed. */
export interface GameInterestFilters {
  sources?: string[] | undefined;
  playtimeMin?: number | undefined;
  playHistory?: string | undefined;
}

/** True when a filter reads Steam library, wishlist or playtime data. */
export function usesSteamActivityFilter(f: GameInterestFilters): boolean {
  if (f.sources?.some((s) => STEAM_ACTIVITY_SOURCES.includes(s))) return true;
  if (f.playtimeMin !== undefined && f.playtimeMin > 0) return true;
  return f.playHistory === 'played_recently' || f.playHistory === 'played_ever';
}

/** The opt-out clause for a Steam-filtered list, or `undefined`. */
export function steamFilterPrivacyCondition(
  f: GameInterestFilters,
  viewer: ShowActivityViewer | undefined,
): SQL | undefined {
  if (!usesSteamActivityFilter(f)) return undefined;
  return showActivityVisibleToSql('"game_interests"."user_id"', viewer);
}
