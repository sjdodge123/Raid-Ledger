/**
 * Demo event plans installer (ROK-2350).
 *
 * Seeds a fixed set of event plans — one per lifecycle state the Plans tab
 * renders differently — so fleet test plans can deep-link them by id.
 * Plans are created by SeedAdmin (a demo user), so the demo clear path
 * removes them with the rest of the demo users' data.
 */
import { inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import {
  clearAdminGameTime,
  installAdminGameTime,
  type SeedSettings,
} from './demo-data-install-admin-gametime.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Side effects outside the DB that the planning seeds keep in step with the
 * rows they write (Codex P2s, ROK-2350).
 */
export interface PlanningSeedHooks {
  /** Drop a plan's pending BullMQ poll-close job (event-plans queue). */
  removePollCloseJob: (planId: string) => Promise<void>;
  /** `GameTimeService.invalidateUserCache` — the composite view is cached. */
  invalidateGameTime: (userId: number) => void;
}

type JobHooks = Pick<PlanningSeedHooks, 'removePollCloseJob'>;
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
/**
 * The seeded poll stays open this long, so the Polling plan does not go
 * stale (expire) a couple of days after an env is seeded.
 */
const SEEDED_POLL_OPEN_DAYS = 30;

/** Three candidate times at 20:00 UTC, 3/4/5 days from `now`. */
function buildPollOptions(now: Date): { date: string; label: string }[] {
  return [3, 4, 5].map((offset) => {
    const d = new Date(now.getTime() + offset * DAY_MS);
    d.setUTCHours(20, 0, 0, 0);
    return { date: d.toISOString(), label: `Option ${offset - 2}` };
  });
}

/**
 * Poll timestamps: a draft has none; the others started an hour ago and run
 * SEEDED_POLL_OPEN_DAYS from `now`. No Discord poll message is seeded
 * (pollChannelId/pollMessageId stay null) — the results view reads that as
 * "no votes yet".
 */
function pollWindow(status: PlanStatus, now: Date) {
  if (status === 'draft') return { pollStartedAt: null, pollEndsAt: null };
  return {
    pollStartedAt: new Date(now.getTime() - HOUR_MS),
    pollEndsAt: new Date(now.getTime() + SEEDED_POLL_OPEN_DAYS * DAY_MS),
  };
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
    pollChannelId: null,
    pollMessageId: null,
    winningOption: null,
    ...pollWindow(seed.status, now),
  };
}

/** SET for a re-install: reset each seeded column to `excluded.*`. */
const reseedSet = () => ({
  title: sql.raw('excluded.title'),
  description: sql.raw('excluded.description'),
  pollOptions: sql.raw('excluded.poll_options'),
  status: sql.raw('excluded.status'),
  pollChannelId: sql.raw('excluded.poll_channel_id'),
  pollMessageId: sql.raw('excluded.poll_message_id'),
  winningOption: sql.raw('excluded.winning_option'),
  pollStartedAt: sql.raw('excluded.poll_started_at'),
  pollEndsAt: sql.raw('excluded.poll_ends_at'),
  updatedAt: sql`now()`,
});

/**
 * Drop each fixed plan's pending poll-close job. A plan published since the
 * last install has one; left behind it would fire on the re-seeded (or
 * deleted) plan and expire it.
 */
async function removeDemoPlanJobs(hooks: JobHooks): Promise<void> {
  for (const id of DEMO_EVENT_PLAN_IDS) await hooks.removePollCloseJob(id);
}

/**
 * Upsert the demo plans; returns how many rows were written. A re-install
 * over a plan that was published, cancelled or converted since restores the
 * seeded state (and drops the plan's pending poll-close job first).
 */
export async function installDemoEventPlans(
  db: Db,
  creatorId: number,
  gameId: number | null,
  hooks: JobHooks,
  now: Date = new Date(),
): Promise<number> {
  await removeDemoPlanJobs(hooks);
  const rows = DEMO_EVENT_PLANS.map((s) =>
    toPlanRow(s, creatorId, gameId, now),
  );
  const inserted = await db
    .insert(schema.eventPlans)
    .values(rows)
    .onConflictDoUpdate({ target: schema.eventPlans.id, set: reseedSet() })
    .returning({ id: schema.eventPlans.id });
  return inserted.length;
}

/** Delete the demo plans by their fixed ids, jobs first (clear path). */
export async function deleteDemoEventPlans(
  db: Db,
  hooks: JobHooks,
): Promise<void> {
  await removeDemoPlanJobs(hooks);
  await db
    .delete(schema.eventPlans)
    .where(inArray(schema.eventPlans.id, [...DEMO_EVENT_PLAN_IDS]));
}

export interface PlanningSeedInput {
  /** Demo users; `allUsers[0]` is SeedAdmin (see installUsers). */
  allUsers: readonly { id: number }[];
  allGames: readonly { id: number }[];
  /** The admin running the install; undefined → bootstrap admin@local. */
  installerId: number | undefined;
}

/**
 * Plans + the installing admin's game-time blocks, run once the demo users
 * and games exist.
 */
export async function installPlanningSeeds(
  db: Db,
  settings: SeedSettings,
  input: PlanningSeedInput,
  hooks: PlanningSeedHooks,
): Promise<void> {
  const seedAdmin = input.allUsers[0];
  if (seedAdmin) {
    const gameId = input.allGames[0]?.id ?? null;
    await installDemoEventPlans(db, seedAdmin.id, gameId, hooks);
  }
  await installAdminGameTime(
    db,
    settings,
    input.installerId,
    hooks.invalidateGameTime,
  );
}

/** Clear-path counterpart of installPlanningSeeds. */
export async function clearPlanningSeeds(
  db: Db,
  settings: SeedSettings,
  hooks: PlanningSeedHooks,
): Promise<void> {
  await deleteDemoEventPlans(db, hooks);
  await clearAdminGameTime(db, settings, hooks.invalidateGameTime);
}
