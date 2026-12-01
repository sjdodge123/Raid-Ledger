/**
 * Demo event plans installer (ROK-2350).
 *
 * Seeds a fixed set of event plans — one per lifecycle state the Plans tab
 * renders differently — so fleet test plans can deep-link them by id.
 * Plans are created by SeedAdmin (a demo user), so the demo clear path
 * removes them with the rest of the demo users' data.
 */
import { inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import {
  clearAdminGameTime,
  installAdminGameTime,
} from './demo-data-install-admin-gametime.helpers';

type Db = PostgresJsDatabase<typeof schema>;
type PlanStatus = 'draft' | 'polling' | 'cancelled';

export interface DemoPlanSeed {
  /** Fixed uuid so test plans can deep-link the plan. */
  id: string;
  title: string;
  status: PlanStatus;
}

/**
 * The seeded plans. `polling` is the schema's "active" state — the plan
 * table has no `active` status (draft | polling | completed | expired |
 * cancelled).
 */
export const DEMO_EVENT_PLANS: readonly DemoPlanSeed[] = [
  {
    id: 'de302350-0000-4000-8000-000000000001',
    title: 'Demo plan — Draft',
    status: 'draft',
  },
  {
    id: 'de302350-0000-4000-8000-000000000002',
    title: 'Demo plan — Polling',
    status: 'polling',
  },
  {
    id: 'de302350-0000-4000-8000-000000000003',
    title: 'Demo plan — Cancelled',
    status: 'cancelled',
  },
];

export const DEMO_EVENT_PLAN_IDS: readonly string[] = DEMO_EVENT_PLANS.map(
  (p) => p.id,
);

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const POLL_DURATION_HOURS = 48;

/** Three candidate times at 20:00 UTC, 3/4/5 days from `now`. */
function buildPollOptions(now: Date): { date: string; label: string }[] {
  return [3, 4, 5].map((offset) => {
    const d = new Date(now.getTime() + offset * DAY_MS);
    d.setUTCHours(20, 0, 0, 0);
    return { date: d.toISOString(), label: `Option ${offset - 2}` };
  });
}

/** Poll timestamps: only a polling plan has a running poll window. */
function pollWindow(status: PlanStatus, now: Date) {
  if (status === 'draft') return { pollStartedAt: null, pollEndsAt: null };
  const started = new Date(now.getTime() - HOUR_MS);
  const ends = new Date(started.getTime() + POLL_DURATION_HOURS * HOUR_MS);
  return { pollStartedAt: started, pollEndsAt: ends };
}

function toPlanRow(
  seed: DemoPlanSeed,
  creatorId: number,
  gameId: number | null,
  now: Date,
) {
  return {
    id: seed.id,
    creatorId,
    title: seed.title,
    description: `Seeded demo plan in the "${seed.status}" state (ROK-2350).`,
    gameId,
    durationMinutes: 120,
    pollOptions: buildPollOptions(now),
    pollDurationHours: POLL_DURATION_HOURS,
    status: seed.status,
    ...pollWindow(seed.status, now),
  };
}

/** Insert the demo plans; returns how many rows were created. */
export async function installDemoEventPlans(
  db: Db,
  creatorId: number,
  gameId: number | null,
  now: Date = new Date(),
): Promise<number> {
  const rows = DEMO_EVENT_PLANS.map((s) =>
    toPlanRow(s, creatorId, gameId, now),
  );
  const inserted = await db
    .insert(schema.eventPlans)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: schema.eventPlans.id });
  return inserted.length;
}

/** Delete the demo plans by their fixed ids (clear path). */
export async function deleteDemoEventPlans(db: Db): Promise<void> {
  await db
    .delete(schema.eventPlans)
    .where(inArray(schema.eventPlans.id, [...DEMO_EVENT_PLAN_IDS]));
}

/**
 * Plans + the real admin's game-time blocks, run once the demo users and
 * games exist. `allUsers[0]` is SeedAdmin (see installUsers).
 */
export async function installPlanningSeeds(
  db: Db,
  allUsers: readonly { id: number }[],
  allGames: readonly { id: number }[],
): Promise<void> {
  const seedAdmin = allUsers[0];
  if (seedAdmin) {
    await installDemoEventPlans(db, seedAdmin.id, allGames[0]?.id ?? null);
  }
  await installAdminGameTime(db);
}

/** Clear-path counterpart of installPlanningSeeds. */
export async function clearPlanningSeeds(db: Db): Promise<void> {
  await deleteDemoEventPlans(db);
  await clearAdminGameTime(db);
}
