/**
 * ROK-2410 — read and write the `twitch:live:v1` snapshot. A malformed value
 * reads as no snapshot.
 */
import type Redis from 'ioredis';
import { z } from 'zod';
import { SET_IF_LEASE_HELD_LUA } from '../../../common/redis-lease';
import {
  TWITCH_LIVE_KEY,
  TWITCH_LIVE_LOCK_KEY,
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

function parseLiveSnapshot(raw: unknown): TwitchLiveSnapshot | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = SnapshotSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function readLiveSnapshot(
  redis: Redis,
): Promise<TwitchLiveSnapshot | null> {
  return parseLiveSnapshot(await redis.get(TWITCH_LIVE_KEY));
}

export type LivePublishResult =
  | { written: false }
  | { written: true; prev: TwitchLiveSnapshot | null };

/**
 * ROK-2425 — SET the snapshot EX 300 only while `twitch:live:lock` still holds
 * `lockValue`, in ONE Lua script (check + read previous + write), so a tick
 * whose Helix fetch outlived its lease can never overwrite a newer tick's set.
 * `prev` is exactly the value this write replaced, for the transition diff.
 */
export async function publishLiveSnapshotIfLockHeld(
  redis: Redis,
  lockValue: string,
  snapshot: TwitchLiveSnapshot,
): Promise<LivePublishResult> {
  const reply: unknown = await redis.eval(
    SET_IF_LEASE_HELD_LUA,
    2,
    TWITCH_LIVE_LOCK_KEY,
    TWITCH_LIVE_KEY,
    lockValue,
    JSON.stringify(snapshot),
    TWITCH_LIVE_TTL_SECONDS,
  );
  if (!Array.isArray(reply) || reply[0] !== 1) return { written: false };
  return { written: true, prev: parseLiveSnapshot(reply[1]) };
}
