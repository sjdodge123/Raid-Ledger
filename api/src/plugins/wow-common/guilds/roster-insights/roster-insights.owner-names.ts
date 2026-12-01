import type { InsightRow } from './roster-insights.types';

/** ROK-2387 — the linked owners whose Discord names a member view needs. */
export function insightOwnerIds(rows: readonly InsightRow[]): number[] {
  return [
    ...new Set(rows.flatMap((r) => (r.userId === null ? [] : [r.userId]))),
  ];
}

/**
 * ROK-2387 — `characterId` → owner's Discord name for the roster rows (the
 * key every named roster-insights row already carries). Empty → omitted.
 */
export function ownerNamesByCharacter(
  rows: readonly InsightRow[],
  names: ReadonlyMap<number, string>,
): { ownerDiscordNames?: Record<string, string> } {
  const byChar: Record<string, string> = {};
  for (const r of rows) {
    const name = r.userId === null ? undefined : names.get(r.userId);
    if (r.characterId && name) byChar[r.characterId] = name;
  }
  return Object.keys(byChar).length > 0 ? { ownerDiscordNames: byChar } : {};
}
