/**
 * ROK-2412 — the announcer's read (D5, D9): the streamer's Twitch link row
 * (re-read, never trusted from the event). ROK-2415: the channel now comes
 * from the Stream Announcements Channel setting, not from bindings.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../../drizzle/schema';
import {
  discordCdnAvatarUrl,
  validDiscordAvatarPair,
} from '../../../users/discord-avatar/discord-avatar.url';

export type AnnounceDb = PostgresJsDatabase<typeof schema>;

export interface AnnounceLinkRow {
  username: string;
  displayName: string | null;
  deactivatedAt: Date | null;
  verifiedAt: Date | null;
  twitchUserId: string | null;
  announceOptIn: boolean;
  discordId: string | null;
  avatar: string | null;
  customAvatarUrl: string | null;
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
      discordId: u.discordId,
      avatar: u.avatar,
      customAvatarUrl: u.customAvatarUrl,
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

/**
 * ROK-2462 — the member's avatar for the card's author line: a custom
 * upload, else an absolute avatar, else their Discord avatar. Null when
 * they have none (the card then shows no icon).
 */
export function authorAvatarUrl(
  row: Pick<AnnounceLinkRow, 'discordId' | 'avatar' | 'customAvatarUrl'>,
): string | null {
  if (row.customAvatarUrl) return row.customAvatarUrl;
  if (row.avatar && /^https?:\/\//i.test(row.avatar)) return row.avatar;
  const pair = validDiscordAvatarPair(row.discordId, row.avatar);
  return pair === null ? null : discordCdnAvatarUrl(pair, 64);
}

/**
 * ROK-2462 — the cover of the library game whose Twitch category is
 * `twitchGameId`, or null (no category, or the game is not in the library).
 */
export async function loadLibraryCover(
  db: AnnounceDb,
  twitchGameId: string,
): Promise<string | null> {
  if (twitchGameId === '') return null;
  const g = schema.games;
  const rows = await db
    .select({ coverUrl: g.coverUrl })
    .from(g)
    .where(eq(g.twitchGameId, twitchGameId))
    .orderBy(asc(g.id))
    .limit(1);
  return rows[0]?.coverUrl ?? null;
}
