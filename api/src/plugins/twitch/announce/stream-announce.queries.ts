/**
 * ROK-2412 — the announcer's reads (D5, D9): the streamer's Twitch link row
 * (re-read, never trusted from the event) and the guild's plain
 * `stream-announcements` text channels.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../../drizzle/schema';

export type AnnounceDb = PostgresJsDatabase<typeof schema>;

/** The binding purpose the announcer posts to. */
export const STREAM_ANNOUNCE_PURPOSE = 'stream-announcements';

export interface AnnounceLinkRow {
  username: string;
  displayName: string | null;
  deactivatedAt: Date | null;
  verifiedAt: Date | null;
  twitchUserId: string | null;
  announceOptIn: boolean;
}

/** The user + twitch link row, or null when either is missing. */
export async function loadAnnounceEligibility(
  db: AnnounceDb,
  userId: number,
): Promise<AnnounceLinkRow | null> {
  const u = schema.users;
  const l = schema.userStreamLinks;
  const rows = await db
    .select({
      username: u.username,
      displayName: u.displayName,
      deactivatedAt: u.deactivatedAt,
      verifiedAt: l.verifiedAt,
      twitchUserId: l.twitchUserId,
      announceOptIn: l.announceOptIn,
    })
    .from(u)
    .innerJoin(l, and(eq(l.userId, u.id), eq(l.platform, 'twitch')))
    .where(eq(u.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The author name to announce under, or null when the player must not be
 * announced: no link, deactivated, unverified, another Twitch account, or
 * opted out.
 */
export function eligibleAuthor(
  row: AnnounceLinkRow | null,
  twitchUserId: string,
): string | null {
  if (row === null) return null;
  if (row.deactivatedAt !== null) return null;
  if (row.verifiedAt === null || row.twitchUserId === null) return null;
  if (row.twitchUserId !== twitchUserId) return null;
  if (!row.announceOptIn) return null;
  return row.displayName ?? row.username;
}

/** Active, game-less, series-less text bindings of the purpose, oldest first. */
export async function streamAnnounceChannels(
  db: AnnounceDb,
  guildId: string,
): Promise<string[]> {
  const b = schema.channelBindings;
  const rows = await db
    .select({ channelId: b.channelId })
    .from(b)
    .where(
      and(
        eq(b.guildId, guildId),
        eq(b.bindingPurpose, STREAM_ANNOUNCE_PURPOSE),
        eq(b.channelType, 'text'),
        isNull(b.gameId),
        isNull(b.recurrenceGroupId),
        eq(b.lifecycleState, 'active'),
      ),
    )
    .orderBy(asc(b.createdAt));
  return [...new Set(rows.map((r) => r.channelId))];
}
