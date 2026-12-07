/**
 * ROK-2421 — repair the Discord smoke harness's OWN fixture identities at the
 * start of every `reset-to-seed`.
 *
 * The companion smoke (`tools/test-bot`) links synthetic Discord snowflakes to
 * demo users and renames them: the operator identity
 * (`setup.ts` `SMOKE_OPERATOR_DISCORD_ID`, username `SmokeOperator`) and the
 * ROK-943 roster (`tests/voice-activity.test.ts`, `smoke-user-0..4`). Once
 * renamed, those rows are no longer in DEMO_USERNAMES, so `clearDemoData`
 * keeps them; a DM fan-out that 10013'd on the fake id leaves them deactivated
 * (the production 10013 → deactivate path is correct and untouched), and the
 * next run on the same env inherits an inactive operator / roster user.
 *
 * Scope (STRICT): a row is repaired only when BOTH its `discord_id` AND its
 * `username` equal one of the exact pairs below. The `9000000000000000000..4`
 * ids decode to a snowflake timestamp around the year 2083, so no real Discord
 * account can hold one; the operator id is paired with the harness-only
 * username. A real member — including on an env cloned from production — never
 * matches. Banned rows are left alone. Reached only through the DEMO_MODE +
 * JWT + admin guarded reset endpoint.
 */
import type { Logger } from '@nestjs/common';
import { and, eq, inArray, or, type SQL } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { reactivateUserById } from '../users/users-reactivate.helpers';

type Db = PostgresJsDatabase<typeof schema>;

export interface SmokeFixtureIdentity {
  discordId: string;
  username: string;
}

/** Mirrors `tools/test-bot/src/smoke/setup.ts` SMOKE_OPERATOR_DISCORD_ID. */
const SMOKE_OPERATOR: SmokeFixtureIdentity = {
  discordId: '100000000000001628',
  username: 'SmokeOperator',
};

/** Mirrors the ROK-943 `fakeIds` / `smoke-user-${i}` in voice-activity.test.ts. */
const SMOKE_ROSTER: SmokeFixtureIdentity[] = [0, 1, 2, 3, 4].map((i) => ({
  discordId: `900000000000000${String(i).padStart(4, '0')}`,
  username: `smoke-user-${i}`,
}));

/** Every (discord_id, username) pair the smoke harness writes. */
export const SMOKE_FIXTURE_IDENTITIES: readonly SmokeFixtureIdentity[] = [
  SMOKE_OPERATOR,
  ...SMOKE_ROSTER,
];

/** WHERE clause: the row carries one of the exact harness pairs. */
export function smokeFixtureIdentityWhere(): SQL {
  const where = or(
    ...SMOKE_FIXTURE_IDENTITIES.map((id) =>
      and(
        eq(schema.users.discordId, id.discordId),
        eq(schema.users.username, id.username),
      ),
    ),
  );
  if (!where) throw new Error('SMOKE_FIXTURE_IDENTITIES is empty');
  return where;
}

export interface SmokeFixtureRepair {
  /** Fixture users whose `deactivated_at` was cleared. */
  reactivated: number[];
  /** Fixture users whose synthetic `discord_id` was unlinked. */
  unlinked: number[];
}

/**
 * Reactivate deactivated harness fixture users and unlink their synthetic
 * snowflakes (setup re-links the operator with `quietDms`; an unlinked roster
 * user can no longer be DM'd at all).
 */
export async function repairSmokeFixtureUsers(
  db: Db,
  logger: Logger,
): Promise<SmokeFixtureRepair> {
  const rows = await db
    .select({
      id: schema.users.id,
      deactivatedAt: schema.users.deactivatedAt,
      bannedAt: schema.users.bannedAt,
    })
    .from(schema.users)
    .where(smokeFixtureIdentityWhere());
  const repair: SmokeFixtureRepair = { reactivated: [], unlinked: [] };
  for (const row of rows) {
    if (row.bannedAt !== null || row.deactivatedAt === null) continue;
    await reactivateUserById(db, row.id, logger);
    repair.reactivated.push(row.id);
  }
  repair.unlinked = rows.map((r) => r.id);
  if (repair.unlinked.length === 0) return repair;
  await db
    .update(schema.users)
    .set({ discordId: null, updatedAt: new Date() })
    .where(inArray(schema.users.id, repair.unlinked));
  return repair;
}
