/**
 * ROK-2411 — DEMO_MODE fixture write: marks a seeded user's Twitch link
 * verified (ROK-2412 ruling 12). Used only by `TwitchDemoTestController`.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { z } from 'zod';
import type * as schema from '../../drizzle/schema';
import { userStreamLinks, users } from '../../drizzle/schema';
import { isUniqueViolation } from '../../guilds/community/community-db-errors';

export const TwitchVerifiedLinkFixtureSchema = z
  .object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^\d{1,20}$/),
    login: z.string().regex(/^[A-Za-z0-9_]{1,25}$/),
    announceOptIn: z.boolean().optional(),
  })
  .strict();

export type TwitchVerifiedLinkFixtureInput = z.infer<
  typeof TwitchVerifiedLinkFixtureSchema
>;

export interface TwitchVerifiedLinkFixtureResult {
  userId: number;
  twitchUserId: string;
  login: string;
  announceOptIn: boolean;
  verifiedAt: string;
}

type Db = PostgresJsDatabase<typeof schema>;

const TAKEN = 'Another user already holds that Twitch account';

/** 404 unknown user, 409 when another user holds the Twitch id. */
async function assertWritable(
  db: Db,
  input: TwitchVerifiedLinkFixtureInput,
): Promise<void> {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);
  if (!user) throw new NotFoundException('User not found');
  const [holder] = await db
    .select({ id: userStreamLinks.id })
    .from(userStreamLinks)
    .where(
      and(
        eq(userStreamLinks.twitchUserId, input.twitchUserId),
        ne(userStreamLinks.userId, input.userId),
      ),
    )
    .limit(1);
  if (holder) throw new ConflictException(TAKEN);
}

/** Upsert the user's `(user_id, 'twitch')` row as verified (one statement). */
async function upsertVerified(db: Db, input: TwitchVerifiedLinkFixtureInput) {
  const values = {
    handle: input.login.toLowerCase(),
    twitchUserId: input.twitchUserId,
    verifiedAt: new Date(),
    announceOptIn: input.announceOptIn ?? false,
  };
  const [row] = await db
    .insert(userStreamLinks)
    .values({ userId: input.userId, platform: 'twitch', ...values })
    .onConflictDoUpdate({
      target: [userStreamLinks.userId, userStreamLinks.platform],
      set: { ...values, updatedAt: new Date() },
    })
    .returning();
  if (!row) throw new Error('Verified-link fixture upsert returned no row');
  return row;
}

/**
 * Pre-checks, then the upsert. The partial unique index on `twitch_user_id`
 * is the race backstop: a clash there is a 409 too (no transaction, so no
 * retry concerns).
 */
export async function writeVerifiedLinkFixture(
  db: Db,
  input: TwitchVerifiedLinkFixtureInput,
): Promise<TwitchVerifiedLinkFixtureResult> {
  await assertWritable(db, input);
  try {
    const row = await upsertVerified(db, input);
    return {
      userId: row.userId,
      twitchUserId: input.twitchUserId,
      login: row.handle,
      announceOptIn: row.announceOptIn,
      verifiedAt: (row.verifiedAt ?? new Date()).toISOString(),
    };
  } catch (err: unknown) {
    if (isUniqueViolation(err)) throw new ConflictException(TAKEN);
    throw err;
  }
}
