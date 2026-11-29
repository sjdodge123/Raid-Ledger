/**
 * Helpers for fetching signup preview data for event lists.
 */
import { eq, asc, inArray, and } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { activeSignup } from './event-find.helpers';

type PreviewCharacter = { gameId: number; avatarUrl: string | null };

type SignupsPreviewItem = {
  id: number;
  discordId: string;
  username: string;
  avatar: string | null;
  customAvatarUrl?: string | null;
  characters?: PreviewCharacter[];
};

/**
 * Fetches the signup rows that still hold a place, with user data, for the
 * given event IDs. ROK-2380 (#9): declined/departed/roached-out signups are
 * left out, so the preview agrees with the event's `signupCount`.
 */
async function fetchSignupRows(
  db: PostgresJsDatabase<typeof schema>,
  eventIds: number[],
) {
  return db
    .select({
      eventId: schema.eventSignups.eventId,
      userId: schema.users.id,
      discordId: schema.users.discordId,
      username: schema.users.username,
      avatar: schema.users.avatar,
      customAvatarUrl: schema.users.customAvatarUrl,
      signedUpAt: schema.eventSignups.signedUpAt,
    })
    .from(schema.eventSignups)
    .innerJoin(schema.users, eq(schema.eventSignups.userId, schema.users.id))
    .where(and(inArray(schema.eventSignups.eventId, eventIds), activeSignup))
    .orderBy(asc(schema.eventSignups.signedUpAt));
}

type SignupRow = Awaited<ReturnType<typeof fetchSignupRows>>[number];

/** Builds a map of userId -> characters from the DB. */
async function fetchCharacterMap(
  db: PostgresJsDatabase<typeof schema>,
  userIds: number[],
): Promise<Map<number, PreviewCharacter[]>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({
      userId: schema.characters.userId,
      gameId: schema.characters.gameId,
      avatarUrl: schema.characters.avatarUrl,
    })
    .from(schema.characters)
    .where(inArray(schema.characters.userId, userIds));
  const map = new Map<number, PreviewCharacter[]>();
  for (const row of rows) {
    const list = map.get(row.userId) ?? [];
    list.push({ gameId: row.gameId, avatarUrl: row.avatarUrl });
    map.set(row.userId, list);
  }
  return map;
}

/** Keeps the first `limit` signups of each event, in fetch order. */
function keepFirstPerEvent(
  signups: SignupRow[],
  limit: number,
): Map<number, SignupRow[]> {
  const kept = new Map<number, SignupRow[]>();
  for (const signup of signups) {
    const list = kept.get(signup.eventId) ?? [];
    if (list.length < limit) list.push(signup);
    kept.set(signup.eventId, list);
  }
  return kept;
}

/** Maps the kept signups to preview items with their characters. */
function attachCharacters(
  kept: Map<number, SignupRow[]>,
  charactersByUser: Map<number, PreviewCharacter[]>,
): Map<number, SignupsPreviewItem[]> {
  const result = new Map<number, SignupsPreviewItem[]>();
  for (const [eventId, signups] of kept) {
    result.set(
      eventId,
      signups.map((signup) => {
        const characters = charactersByUser.get(signup.userId);
        return {
          id: signup.userId,
          discordId: signup.discordId ?? '',
          username: signup.username,
          avatar: signup.avatar,
          customAvatarUrl: signup.customAvatarUrl,
          ...(characters !== undefined ? { characters } : {}),
        };
      }),
    );
  }
  return result;
}

/**
 * Fetches signup preview items grouped by event ID. ROK-2380 (#9): trims to
 * `limit` per event before loading characters, so only the shown users'
 * characters are fetched.
 */
export async function getSignupsPreviewForEvents(
  db: PostgresJsDatabase<typeof schema>,
  eventIds: number[],
  limit = 5,
): Promise<Map<number, SignupsPreviewItem[]>> {
  if (eventIds.length === 0) return new Map();
  const kept = keepFirstPerEvent(await fetchSignupRows(db, eventIds), limit);
  const userIds = [...new Set([...kept.values()].flat().map((s) => s.userId))];
  const charactersByUser = await fetchCharacterMap(db, userIds);
  return attachCharacters(kept, charactersByUser);
}
