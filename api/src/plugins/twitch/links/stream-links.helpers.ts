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
 * `SET` of the upsert's conflict branch. When the canonical handle of a
 * Twitch row changes, the old verification and announce opt-in must not
 * carry to the new channel (ROK-2411/2412 depend on it): `twitch_user_id`,
 * `verified_at` and `announce_opt_in` reset in the same statement. The same
 * handle only bumps `updated_at`.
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
