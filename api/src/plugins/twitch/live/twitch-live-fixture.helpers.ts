/**
 * ROK-2410 — the DEMO_MODE live fixture: a Redis hash `userId` → login in
 * `twitch:live:fixture` (TTL 1 h). Written by the admin test route, read by
 * the live route in DEMO_MODE only. Emits nothing.
 */
import type Redis from 'ioredis';
import {
  TWITCH_LIVE_FIXTURE_KEY,
  TWITCH_LIVE_FIXTURE_TTL_SECONDS,
} from './twitch-live.constants';

export interface TwitchFixtureEntry {
  userId: number;
  login: string;
}

/** Every fixture entry; a non-numeric field is ignored. */
export async function readLiveFixture(
  redis: Redis,
): Promise<TwitchFixtureEntry[]> {
  const hash = await redis.hgetall(TWITCH_LIVE_FIXTURE_KEY);
  return Object.entries(hash).flatMap(([field, login]) => {
    const userId = Number(field);
    return Number.isInteger(userId) && userId > 0 && login
      ? [{ userId, login }]
      : [];
  });
}

/** Put the user in (live) or take them out of the fixture set. */
export async function writeLiveFixture(
  redis: Redis,
  entry: TwitchFixtureEntry,
  live: boolean,
): Promise<void> {
  const field = String(entry.userId);
  if (live) {
    await redis.hset(TWITCH_LIVE_FIXTURE_KEY, { [field]: entry.login });
  } else {
    await redis.hdel(TWITCH_LIVE_FIXTURE_KEY, field);
  }
  await redis.expire(TWITCH_LIVE_FIXTURE_KEY, TWITCH_LIVE_FIXTURE_TTL_SECONDS);
}
