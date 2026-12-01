/**
 * Game-time override upsert (ROK-2383 #12).
 *
 * One multi-row `INSERT … ON CONFLICT DO UPDATE` per chunk instead of one
 * statement per cell. Postgres rejects a statement that touches the same
 * conflict key twice ("ON CONFLICT DO UPDATE command cannot affect row a
 * second time"), so the cells are deduped by (date, hour) first — the LAST
 * entry wins, which is what the old one-upsert-per-cell loop produced.
 */
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';

/** Six bind params per row keeps a chunk far below Postgres' 65 535 cap. */
export const OVERRIDE_UPSERT_CHUNK_SIZE = 1000;

export interface GameTimeOverrideInput {
  date: string;
  hour: number;
  status: string;
}

const NUMERIC_YMD = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;

/**
 * Zero-pad a numeric Y-M-D ("2026-12-1" -> "2026-12-01") so two spellings of
 * one day share a conflict key; any other string is returned as-is. No `Date`
 * parsing, so no timezone shift.
 */
export function normaliseOverrideDate(date: string): string {
  return date.replace(
    NUMERIC_YMD,
    (_m, y: string, mo: string, d: string) =>
      `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`,
  );
}

/**
 * Dedupe by (normalised date, hour); a later entry replaces an earlier one.
 * The returned rows carry the normalised date, so key and written value agree.
 */
export function dedupeOverrides(
  overrides: GameTimeOverrideInput[],
): GameTimeOverrideInput[] {
  const byCell = new Map<string, GameTimeOverrideInput>();
  for (const o of overrides) {
    const date = normaliseOverrideDate(o.date);
    byCell.set(`${date}:${o.hour}`, { ...o, date });
  }
  return [...byCell.values()];
}

/**
 * Upsert a user's per-hour overrides in chunks of
 * {@link OVERRIDE_UPSERT_CHUNK_SIZE}. Run it inside the caller's transaction.
 */
export async function upsertGameTimeOverrides(
  tx: PostgresJsDatabase<typeof schema>,
  userId: number,
  overrides: GameTimeOverrideInput[],
  now: Date,
): Promise<void> {
  const rows = dedupeOverrides(overrides).map((o) => ({
    userId,
    date: o.date,
    hour: o.hour,
    status: o.status,
    createdAt: now,
    updatedAt: now,
  }));
  for (let i = 0; i < rows.length; i += OVERRIDE_UPSERT_CHUNK_SIZE) {
    await tx
      .insert(schema.gameTimeOverrides)
      .values(rows.slice(i, i + OVERRIDE_UPSERT_CHUNK_SIZE))
      .onConflictDoUpdate({
        target: [
          schema.gameTimeOverrides.userId,
          schema.gameTimeOverrides.date,
          schema.gameTimeOverrides.hour,
        ],
        set: { status: sql`excluded.status`, updatedAt: now },
      });
  }
}
