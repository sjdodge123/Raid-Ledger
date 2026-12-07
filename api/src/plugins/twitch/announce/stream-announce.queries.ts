/**
 * ROK-2412 — the announcer's read (D5, D9): the streamer's Twitch link row
 * (re-read, never trusted from the event). ROK-2415: the channel now comes
 * from the Stream Announcements Channel setting, not from bindings.
 */
import { and, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../../drizzle/schema';

export type AnnounceDb = PostgresJsDatabase<typeof schema>;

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
