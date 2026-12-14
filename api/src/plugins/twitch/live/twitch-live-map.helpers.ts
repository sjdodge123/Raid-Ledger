/**
 * ROK-2410 — load the Twitch link rows the poll checks, and map a Helix
 * response back onto Raid Ledger users.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../../drizzle/schema';
import { activeUsersFilter } from '../../../users/users-active.helpers';
import type { HelixStream } from './twitch-helix-streams.helpers';
import type { TwitchLiveSetEntry } from './twitch-live.types';

export interface TwitchLinkRow {
  id: number;
  userId: number;
  handle: string;
  twitchUserId: string | null;
}

/** In-memory extras of this tick, never written to Redis. */
export interface LiveEntryMeta {
  title: string;
  gameName: string;
  gameId: string;
  verified: boolean;
}

export interface MappedLiveSet {
  entries: TwitchLiveSetEntry[];
  meta: Map<number, LiveEntryMeta>;
  /**
   * Verified rows whose Helix login differs from the stored handle, with the
   * Twitch user id matched on (the rename is applied only while it still holds).
   */
  renames: { id: number; login: string; twitchUserId: string }[];
}

/** Twitch rows of users who are neither deactivated nor banned. */
export function loadTwitchLinkRows(
  db: PostgresJsDatabase<typeof schema>,
): Promise<TwitchLinkRow[]> {
  const l = schema.userStreamLinks;
  return db
    .select({
      id: l.id,
      userId: l.userId,
      handle: l.handle,
      twitchUserId: l.twitchUserId,
    })
    .from(l)
    .innerJoin(schema.users, eq(schema.users.id, l.userId))
    .where(
      and(
        eq(l.platform, 'twitch'),
        activeUsersFilter(),
        isNull(schema.users.bannedAt),
      ),
    );
}

/** Verified rows match by Helix user_id only; typed rows by lowercase login. */
function findStream(
  row: TwitchLinkRow,
  byId: Map<string, HelixStream>,
  byLogin: Map<string, HelixStream>,
): HelixStream | undefined {
  if (row.twitchUserId) return byId.get(row.twitchUserId);
  return byLogin.get(row.handle.toLowerCase());
}

function toEntry(row: TwitchLinkRow, s: HelixStream): TwitchLiveSetEntry {
  return {
    userId: row.userId,
    twitchUserId: s.user_id,
    login: s.user_login.toLowerCase(),
    displayName: s.user_name,
    streamId: s.id,
    startedAt: s.started_at,
  };
}

/** Two RL users with the same typed login both map to the one stream. */
export function mapStreamsToEntries(
  rows: readonly TwitchLinkRow[],
  streams: readonly HelixStream[],
): MappedLiveSet {
  const byId = new Map(streams.map((s) => [s.user_id, s]));
  const byLogin = new Map(streams.map((s) => [s.user_login.toLowerCase(), s]));
  const out: MappedLiveSet = { entries: [], meta: new Map(), renames: [] };
  for (const row of rows) {
    const stream = findStream(row, byId, byLogin);
    if (!stream) continue;
    const entry = toEntry(row, stream);
    out.entries.push(entry);
    out.meta.set(row.userId, {
      title: stream.title,
      gameName: stream.game_name,
      gameId: stream.game_id,
      verified: row.twitchUserId !== null,
    });
    if (row.twitchUserId && entry.login !== row.handle) {
      out.renames.push({
        id: row.id,
        login: entry.login,
        twitchUserId: row.twitchUserId,
      });
    }
  }
  return out;
}
