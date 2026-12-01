/**
 * Demo game-time blocks for the admin who installs the demo data (ROK-2350).
 *
 * The signed-in admin is not a demo user, so the demo game-time seed never
 * gave them a grid and the game-time block inspector could not be reached
 * live. Install seeds a fixed set of blocks for the installing admin only
 * (falling back to the bootstrap admin@local account when no request user
 * is known), and only when their grid is empty. The seeded user ids are
 * recorded in `app_settings`; clear touches ONLY those users, and only while
 * their grid still equals the seeded set exactly — any other grid, including
 * a subset or superset of the seeded slots, is the admin's own and is kept.
 */
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { SETTING_KEYS } from '../drizzle/schema/app-settings';
import type { SettingsService } from '../settings/settings.service';
import { CLAIM_ADMIN_EMAIL } from '../setup-claim/claim-admin.repository';

type Db = PostgresJsDatabase<typeof schema>;
/** The settings surface the seed needs (durable record of seeded users). */
export type SeedSettings = Pick<SettingsService, 'get' | 'set' | 'delete'>;
/**
 * `GameTimeService.invalidateUserCache`: the composite view is cached per
 * user, so a seeded or cleared grid would otherwise read stale for minutes.
 */
export type InvalidateGameTime = (userId: number) => void;

const SEEDED_IDS_KEY = SETTING_KEYS.DEMO_ADMIN_GAMETIME_USER_IDS;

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

/** Exposed for the spec: keys of the seeded slots. */
export function adminGameTimeSlotKeys(): string[] {
  return adminGameTimeSlots().map(slotKey);
}

/** The bootstrap admin@local admin's id, or null when it does not exist. */
async function findBootstrapAdminId(db: Db): Promise<number | null> {
  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.localCredentials)
    .innerJoin(
      schema.users,
      eq(schema.users.id, schema.localCredentials.userId),
    )
    .where(
      and(
        eq(schema.localCredentials.email, CLAIM_ADMIN_EMAIL),
        eq(schema.users.role, 'admin'),
      ),
    )
    .limit(1);
  return rows[0]?.id ?? null;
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

const isUserId = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v);

/** User ids recorded as holding the seeded grid ([] when none/garbled). */
export async function readSeededAdminIds(
  settings: SeedSettings,
): Promise<number[]> {
  const raw = await settings.get(SEEDED_IDS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isUserId) : [];
  } catch {
    return [];
  }
}

async function recordSeededAdmin(settings: SeedSettings, userId: number) {
  const ids = new Set(await readSeededAdminIds(settings));
  ids.add(userId);
  await settings.set(SEEDED_IDS_KEY, JSON.stringify([...ids]));
}

/**
 * Seed the blocks for the installer (else the bootstrap admin) when their
 * grid is empty; returns rows added.
 */
export async function installAdminGameTime(
  db: Db,
  settings: SeedSettings,
  installerId: number | undefined,
  invalidate: InvalidateGameTime,
): Promise<number> {
  const userId = installerId ?? (await findBootstrapAdminId(db));
  if (userId === null) return 0;
  if ((await slotsForUser(db, userId)).length > 0) return 0;
  const inserted = await db
    .insert(schema.gameTimeTemplates)
    .values(adminGameTimeSlots().map((s) => ({ userId, ...s })))
    .onConflictDoNothing()
    .returning({ id: schema.gameTimeTemplates.id });
  if (inserted.length > 0) {
    await recordSeededAdmin(settings, userId);
    invalidate(userId);
  }
  return inserted.length;
}

/** True when the grid is exactly the seeded set — no more, no fewer. */
function isExactlySeeded(rows: { dayOfWeek: number; startHour: number }[]) {
  const seeded = adminGameTimeSlotKeys();
  const keys = new Set(rows.map(slotKey));
  return (
    rows.length === seeded.length &&
    keys.size === seeded.length &&
    seeded.every((k) => keys.has(k))
  );
}

/** Remove the seeded grid from recorded users whose grid is unchanged. */
export async function clearAdminGameTime(
  db: Db,
  settings: SeedSettings,
  invalidate: InvalidateGameTime,
): Promise<void> {
  for (const userId of await readSeededAdminIds(settings)) {
    if (!isExactlySeeded(await slotsForUser(db, userId))) continue;
    await db
      .delete(schema.gameTimeTemplates)
      .where(eq(schema.gameTimeTemplates.userId, userId));
    invalidate(userId);
  }
  await settings.delete(SEEDED_IDS_KEY);
}
