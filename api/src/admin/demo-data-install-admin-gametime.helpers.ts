/**
 * Demo game-time blocks for the env's real admin(s) (ROK-2350).
 *
 * The signed-in admin is not a demo user, so the demo game-time seed never
 * gave them a grid and the game-time block inspector could not be reached
 * live. This seeds a fixed set of blocks for every non-demo admin who has
 * no game time yet, and the clear path removes them only while the admin's
 * grid still holds nothing but seeded blocks (an admin who has since added
 * their own game time keeps everything).
 */
import { and, eq, notInArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { DEMO_USERNAMES } from './demo-data.constants';

type Db = PostgresJsDatabase<typeof schema>;

export interface AdminGameTimeBlock {
  /** 0 = Monday … 6 = Sunday (game_time_templates convention). */
  dayOfWeek: number;
  /** First hour of the block (inclusive). */
  startHour: number;
  /** Hour the block ends (exclusive). */
  endHour: number;
}

/** Five contiguous blocks on fixed days/hours. */
export const ADMIN_GAME_TIME_BLOCKS: readonly AdminGameTimeBlock[] = [
  { dayOfWeek: 0, startHour: 19, endHour: 22 }, // Mon 19:00–22:00
  { dayOfWeek: 2, startHour: 19, endHour: 23 }, // Wed 19:00–23:00
  { dayOfWeek: 4, startHour: 20, endHour: 24 }, // Fri 20:00–24:00
  { dayOfWeek: 5, startHour: 14, endHour: 18 }, // Sat 14:00–18:00
  { dayOfWeek: 6, startHour: 10, endHour: 13 }, // Sun 10:00–13:00
];

/** The hour slots the blocks expand to. */
export function adminGameTimeSlots(): {
  dayOfWeek: number;
  startHour: number;
}[] {
  return ADMIN_GAME_TIME_BLOCKS.flatMap((b) =>
    Array.from({ length: b.endHour - b.startHour }, (_, i) => ({
      dayOfWeek: b.dayOfWeek,
      startHour: b.startHour + i,
    })),
  );
}

const slotKey = (s: { dayOfWeek: number; startHour: number }) =>
  `${s.dayOfWeek}:${s.startHour}`;

/** Ids of admins that are not demo users (the env's real admin accounts). */
async function findRealAdminIds(db: Db): Promise<number[]> {
  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.role, 'admin'),
        notInArray(schema.users.username, [...DEMO_USERNAMES]),
      ),
    );
  return rows.map((r) => r.id);
}

async function slotsForUser(db: Db, userId: number) {
  return db
    .select({
      dayOfWeek: schema.gameTimeTemplates.dayOfWeek,
      startHour: schema.gameTimeTemplates.startHour,
    })
    .from(schema.gameTimeTemplates)
    .where(eq(schema.gameTimeTemplates.userId, userId));
}

/** Seed the blocks for each real admin with an empty grid; returns rows added. */
export async function installAdminGameTime(db: Db): Promise<number> {
  const slots = adminGameTimeSlots();
  let added = 0;
  for (const userId of await findRealAdminIds(db)) {
    if ((await slotsForUser(db, userId)).length > 0) continue;
    const inserted = await db
      .insert(schema.gameTimeTemplates)
      .values(slots.map((s) => ({ userId, ...s })))
      .onConflictDoNothing()
      .returning({ id: schema.gameTimeTemplates.id });
    added += inserted.length;
  }
  return added;
}

/** True when every slot the user has is one of the seeded slots. */
function onlySeeded(rows: { dayOfWeek: number; startHour: number }[]) {
  const seeded = new Set(adminGameTimeSlots().map(slotKey));
  return rows.length > 0 && rows.every((r) => seeded.has(slotKey(r)));
}

/** Remove the seeded blocks from admins whose grid is still seed-only. */
export async function clearAdminGameTime(db: Db): Promise<void> {
  for (const userId of await findRealAdminIds(db)) {
    if (!onlySeeded(await slotsForUser(db, userId))) continue;
    await db
      .delete(schema.gameTimeTemplates)
      .where(eq(schema.gameTimeTemplates.userId, userId));
  }
}

/** Exposed for the spec: keys of the seeded slots. */
export function adminGameTimeSlotKeys(): string[] {
  return adminGameTimeSlots().map(slotKey);
}
