import { sql } from 'drizzle-orm';
import {
  STREAM_PLATFORMS,
  buildStreamLinkUrl,
  type StreamLinkDto,
  type StreamPlatform,
} from '@raid-ledger/contract';
import { userStreamLinks } from '../../../drizzle/schema';

/** The columns a link read needs. */
export interface StreamLinkRow {
  platform: StreamPlatform;
  handle: string;
  verifiedAt: Date | null;
  announceOptIn: boolean;
}

/** One stored row → the read DTO; the URL is always built by the server. */
export function toStreamLinkDto(row: StreamLinkRow): StreamLinkDto {
  return {
    platform: row.platform,
    handle: row.handle,
    url: buildStreamLinkUrl(row.platform, row.handle),
    verified: row.verifiedAt !== null,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    announceOptIn: row.announceOptIn,
  };
}

/** Rows in the display order twitch, youtube, kick. */
export function sortByPlatform<T extends { platform: StreamPlatform }>(
  rows: readonly T[],
): T[] {
  const rank = (p: StreamPlatform) => STREAM_PLATFORMS.indexOf(p);
  return [...rows].sort((a, b) => rank(a.platform) - rank(b.platform));
}

/** A stored `platform` value narrowed to the platform union, else null. */
export function asPlatform(value: string): StreamPlatform | null {
  return STREAM_PLATFORMS.find((p) => p === value) ?? null;
}

/**
 * `WHERE` of the upsert's conflict branch (ROK-2411 lock): a VERIFIED Twitch
 * row refuses a different canonical handle. The conflict branch then updates
 * nothing and `RETURNING` yields no row, which the service maps to a 409.
 * Same handle, unverified rows and the other platforms always update.
 */
export function upsertConflictWhere() {
  return sql`NOT (${userStreamLinks.platform} = 'twitch' AND ${userStreamLinks.verifiedAt} IS NOT NULL AND ${userStreamLinks.handle} IS DISTINCT FROM excluded.handle)`;
}

/**
 * `SET` of the upsert's conflict branch. Since the ROK-2411 lock
 * (`upsertConflictWhere`) a verified Twitch row never reaches this with a
 * new handle; the only reachable "changed" case is an unverified Twitch row,
 * whose verification columns are already empty. The reset stays as a
 * backstop so an old verification or announce opt-in can never carry to a
 * new channel. The same handle only bumps `updated_at`.
 */
export function upsertConflictSet() {
  const changed = sql`(${userStreamLinks.platform} = 'twitch' AND ${userStreamLinks.handle} IS DISTINCT FROM excluded.handle)`;
  return {
    handle: sql`excluded.handle`,
    twitchUserId: sql`CASE WHEN ${changed} THEN NULL ELSE ${userStreamLinks.twitchUserId} END`,
    verifiedAt: sql`CASE WHEN ${changed} THEN NULL ELSE ${userStreamLinks.verifiedAt} END`,
    announceOptIn: sql`CASE WHEN ${changed} THEN false ELSE ${userStreamLinks.announceOptIn} END`,
    updatedAt: sql`now()`,
  };
}
