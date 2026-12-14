/**
 * ROK-2462 — the last go-live post of one player, kept in Redis so the bot
 * can edit it: to ENDED when the stream stops, and back to LIVE when a new
 * broadcast starts soon after. Twitch-derived, so Redis with a TTL under a
 * day and never Postgres (spike §3): 20 h while live, 30 min once ended.
 */
import type Redis from 'ioredis';
import { z } from 'zod';
import type { StreamAnnounceEmbedInput } from './stream-announce.embed';

/** A new broadcast this soon after the last one ended reuses the post. */
export const REOPEN_WINDOW_SECONDS = 1_800;

const InputSchema = z.object({
  authorName: z.string(),
  login: z.string(),
  displayName: z.string(),
  title: z.string(),
  gameName: z.string(),
  startedAt: z.string(),
  streamId: z.string(),
  avatarUrl: z.string().nullable(),
  coverUrl: z.string().nullable(),
});

const RecordSchema = z.object({
  channelId: z.string(),
  messageId: z.string(),
  input: InputSchema,
  /** ISO time the stream stopped; null while it is live. */
  endedAt: z.string().nullable(),
});

export interface StreamPostRecord {
  channelId: string;
  messageId: string;
  input: StreamAnnounceEmbedInput;
  endedAt: string | null;
}

export function streamPostKey(userId: number): string {
  return `twitch:announce-post:${userId}`;
}

/** The player's last post, or null (none, expired, or unreadable). */
export async function readStreamPost(
  redis: Redis,
  userId: number,
): Promise<StreamPostRecord | null> {
  const raw = await redis.get(streamPostKey(userId));
  if (raw === null) return null;
  try {
    const parsed = RecordSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeStreamPost(
  redis: Redis,
  userId: number,
  record: StreamPostRecord,
  ttlSeconds: number,
): Promise<void> {
  const key = streamPostKey(userId);
  await redis.set(key, JSON.stringify(record), 'EX', ttlSeconds);
}

/** True when a post that ended at `endedAt` may still be re-opened at `now`. */
export function withinReopenWindow(
  endedAt: string | null,
  now: number,
): boolean {
  if (endedAt === null) return false;
  const ended = Date.parse(endedAt);
  if (!Number.isFinite(ended)) return false;
  return now - ended <= REOPEN_WINDOW_SECONDS * 1_000;
}
