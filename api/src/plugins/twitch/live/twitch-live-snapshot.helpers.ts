/**
 * ROK-2410 — read and write the `twitch:live:v1` snapshot. A malformed value
 * reads as no snapshot.
 */
import type Redis from 'ioredis';
import { z } from 'zod';
import {
  TWITCH_LIVE_KEY,
  TWITCH_LIVE_TTL_SECONDS,
} from './twitch-live.constants';
import type { TwitchLiveSnapshot } from './twitch-live.types';

const SnapshotSchema = z.object({
  at: z.string(),
  entries: z.array(
    z.object({
      userId: z.number().int(),
      twitchUserId: z.string(),
      login: z.string(),
      displayName: z.string(),
      streamId: z.string(),
      startedAt: z.string(),
    }),
  ),
});

export async function readLiveSnapshot(
  redis: Redis,
): Promise<TwitchLiveSnapshot | null> {
  const raw = await redis.get(TWITCH_LIVE_KEY);
  if (!raw) return null;
  try {
    const parsed = SnapshotSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeLiveSnapshot(
  redis: Redis,
  snapshot: TwitchLiveSnapshot,
): Promise<void> {
  await redis.set(
    TWITCH_LIVE_KEY,
    JSON.stringify(snapshot),
    'EX',
    TWITCH_LIVE_TTL_SECONDS,
  );
}
