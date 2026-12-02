/**
 * SQL predicates behind LFG player invites (ROK-1455 §8 Lane A).
 *
 * Every limit is a plain read over `lfg_invites` on the handle the caller
 * passes — the service hands in its transaction so the counts and the insert
 * see one snapshot under the advisory locks (D4/D5).
 *
 * Eligibility REUSES `eligibleUser()` (D10 / AC5) — there is deliberately no
 * second deactivated/banned literal in this file; a source guard in the
 * integration spec pins that.
 */
import { and, count, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import { defined } from '../common/defined.helpers';
import { isDiscordSnowflake } from '../notifications/discord-notification.constants';
import { resolveChannelPrefs } from '../notifications/notification-mapping.helpers';
import { eligibleUser, liveIntent, type LfgDb } from './lfg-query.helpers';
import { LFG_INVITE_NOTIFICATION_TYPE } from './lfg-invite.constants';
import type { LfgGroupScope } from './lfg-group-scope.helpers';

export type LfgInviteRow = typeof schema.lfgInvites.$inferSelect;

/** Invites `recipientUserId` received from ANY group since `since` (AC2). */
export async function countRecipientInvitesSince(
  db: LfgDb,
  recipientUserId: number,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(schema.lfgInvites)
    .where(
      and(
        eq(schema.lfgInvites.recipientUserId, recipientUserId),
        gt(schema.lfgInvites.sentAt, since),
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * Invites the group sent since `since` (AC3). ROK-2352: the cap is per
 * `(game, group_key)`; a null scope (the fold) counts the whole game.
 */
export async function countGroupInvitesSince(
  db: LfgDb,
  gameId: number,
  since: Date,
  groupKey: LfgGroupScope = null,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(schema.lfgInvites)
    .where(
      and(
        eq(schema.lfgInvites.gameId, gameId),
        gt(schema.lfgInvites.sentAt, since),
        inviteGroupFilter(groupKey),
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * ROK-2326: invites `inviterUserId` sent for `gameId` since `since`, across
 * every group of the game — the per-inviter budget. Read under the game lock.
 */
export async function countInviterInvitesSince(
  db: LfgDb,
  inviterUserId: number,
  gameId: number,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(schema.lfgInvites)
    .where(
      and(
        eq(schema.lfgInvites.inviterUserId, inviterUserId),
        eq(schema.lfgInvites.gameId, gameId),
        gt(schema.lfgInvites.sentAt, since),
      ),
    );
  return Number(row?.n ?? 0);
}

/** ROK-2352: `eq(group_key)` for a keyed scope; nothing for the fold (null). */
function inviteGroupFilter(groupKey: LfgGroupScope) {
  return groupKey === null
    ? undefined
    : eq(schema.lfgInvites.groupKey, groupKey);
}

/**
 * The most recent invite for `(recipient, game)` inside the horizon, declined
 * or not — either one blocks a repeat (AC4). ROK-2352: a keyed `groupKey`
 * narrows it to that group, so an invite to one dungeon does not block an
 * invite to another; null (the fold) reads the whole game as before.
 */
export async function findLiveInviteFor(
  db: LfgDb,
  recipientUserId: number,
  gameId: number,
  horizonStart: Date,
  groupKey: LfgGroupScope = null,
): Promise<LfgInviteRow | null> {
  const [row] = await db
    .select()
    .from(schema.lfgInvites)
    .where(
      and(
        eq(schema.lfgInvites.recipientUserId, recipientUserId),
        eq(schema.lfgInvites.gameId, gameId),
        gt(schema.lfgInvites.sentAt, horizonStart),
        inviteGroupFilter(groupKey),
      ),
    )
    .orderBy(sql`${schema.lfgInvites.sentAt} DESC`)
    .limit(1);
  return row ?? null;
}

/** Neither deactivated nor banned — the shared ROK-313 predicate (D10). */
export async function recipientIsEligible(
  db: LfgDb,
  userId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.id, userId), eligibleUser()))
    .limit(1);
  return row !== undefined;
}

/**
 * A real Discord snowflake is linked — checked BEFORE the insert so the
 * budget is never spent on a DM that cannot be delivered (§10). Mirrors the
 * `resolveDiscordId` test the dispatcher applies again downstream.
 */
export async function recipientHasLinkedDiscord(
  db: LfgDb,
  userId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ discordId: schema.users.discordId })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return isDiscordSnowflake(row?.discordId);
}

/**
 * The preferences for the invite type, resolved over DEFAULT_CHANNEL_PREFS
 * exactly as the delivery path resolves them (TDB:899): ONLY a `false` opts
 * out; a missing key or a missing row takes the type's default, which is ON
 * for both LFG invite types, so it sends (D2, T-A9).
 *
 * Only `discord: false` silences the invite, and it is checked BEFORE the row
 * is written (§10 — the budget must not be spent on a DM that cannot land):
 * it is the dispatcher's own `isTypeDisabledForUser` skip. `inApp: false` no
 * longer does (ROK-2290): `NotificationService.create` writes a hidden row and
 * still dispatches the DM when the bell is off and Discord is on. (It used to
 * return null before `dispatchDiscord`, which is why M1 opted it out.)
 */
export async function recipientOptedOut(
  db: LfgDb,
  userId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ prefs: schema.userNotificationPreferences.channelPrefs })
    .from(schema.userNotificationPreferences)
    .where(eq(schema.userNotificationPreferences.userId, userId))
    .limit(1);
  const typePrefs = resolveChannelPrefs(row?.prefs)[
    LFG_INVITE_NOTIFICATION_TYPE
  ];
  return typePrefs.discord === false;
}

/**
 * Already in the group — the same read the affinity DM uses (§10).
 * ROK-2352: `scope` narrows to one group; null = any hand in the game.
 */
export async function holdsLiveIntent(
  db: LfgDb,
  userId: number,
  gameId: number,
  now: Date,
  scope: LfgGroupScope = null,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.lfgIntents.id })
    .from(schema.lfgIntents)
    .innerJoin(schema.users, eq(schema.users.id, schema.lfgIntents.userId))
    .where(
      and(
        eq(schema.lfgIntents.userId, userId),
        eq(schema.lfgIntents.gameId, gameId),
        liveIntent(now, scope),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Write the durable record — the same transaction that counted (D4). */
export async function insertInvite(
  db: LfgDb,
  input: {
    recipientUserId: number;
    inviterUserId: number;
    gameId: number;
    /** ROK-2352: the group invited into; omitted = `''`. */
    groupKey?: string;
  },
): Promise<LfgInviteRow> {
  const [row] = await db.insert(schema.lfgInvites).values(input).returning();
  return defined(row, 'inserted invite row');
}

/**
 * Of `userIds`, those the group for `gameId` invited inside the horizon —
 * the `inviteState` projection for the suggestions read (D7). Declined rows
 * count: the wire never distinguishes them from `sent`. ROK-2352: a keyed
 * `groupKey` reads only that group's invites; null reads the whole game.
 */
export async function findInvitedUserIds(
  db: LfgDb,
  gameId: number,
  userIds: number[],
  horizonStart: Date,
  groupKey: LfgGroupScope = null,
): Promise<Set<number>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .select({ userId: schema.lfgInvites.recipientUserId })
    .from(schema.lfgInvites)
    .where(
      and(
        eq(schema.lfgInvites.gameId, gameId),
        inArray(schema.lfgInvites.recipientUserId, userIds),
        gt(schema.lfgInvites.sentAt, horizonStart),
        inviteGroupFilter(groupKey),
      ),
    );
  return new Set(rows.map((r) => r.userId));
}

/**
 * The decline effect (D12): stamp the clicker's newest un-declined live row.
 * ROK-2352: a keyed `groupKey` (a v2 DM button) declines only that group's
 * invite; null (a v1 button) takes the newest in the game, as before.
 */
export async function declineLiveInvite(
  db: LfgDb,
  recipientUserId: number,
  gameId: number,
  now: Date,
  groupKey: LfgGroupScope = null,
): Promise<LfgInviteRow | null> {
  const target = await db
    .select({ id: schema.lfgInvites.id })
    .from(schema.lfgInvites)
    .where(
      and(
        eq(schema.lfgInvites.recipientUserId, recipientUserId),
        eq(schema.lfgInvites.gameId, gameId),
        isNull(schema.lfgInvites.declinedAt),
        inviteGroupFilter(groupKey),
      ),
    )
    .orderBy(sql`${schema.lfgInvites.sentAt} DESC`)
    .limit(1);
  if (!target[0]) return null;
  const [row] = await db
    .update(schema.lfgInvites)
    .set({ declinedAt: now })
    .where(eq(schema.lfgInvites.id, target[0].id))
    .returning();
  return row ?? null;
}

/**
 * The recipient's Steam lifetime playtime for the game, in MINUTES, from the
 * `steam_library` interest row (D11 / AC6). Null when there is no such row or
 * the row carries no playtime — the DM then omits the library field entirely.
 */
export async function steamPlaytimeMinutes(
  db: LfgDb,
  userId: number,
  gameId: number,
): Promise<number | null> {
  const [row] = await db
    .select({ minutes: schema.gameInterests.playtimeForever })
    .from(schema.gameInterests)
    .where(
      and(
        eq(schema.gameInterests.userId, userId),
        eq(schema.gameInterests.gameId, gameId),
        eq(schema.gameInterests.source, 'steam_library'),
      ),
    )
    .limit(1);
  return typeof row?.minutes === 'number' ? row.minutes : null;
}
