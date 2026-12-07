/**
 * ROK-2412 D3/D4 — one announcement per (Helix stream id, channel): a Redis
 * `SET … EX … NX` claim with a 20 h TTL. Twitch-derived state stays in Redis.
 */
import type Redis from 'ioredis';

/** 20 h: under a day, long enough for a marathon stream. */
export const ANNOUNCE_CLAIM_TTL_SECONDS = 72_000;

export function announceClaimKey(streamId: string, channelId: string): string {
  return `twitch:announce:${streamId}:${channelId}`;
}

/** True when this call won the claim (nobody announced it yet). */
export async function claimAnnounce(
  redis: Redis,
  streamId: string,
  channelId: string,
): Promise<boolean> {
  const key = announceClaimKey(streamId, channelId);
  const res = await redis.set(key, '1', 'EX', ANNOUNCE_CLAIM_TTL_SECONDS, 'NX');
  return res === 'OK';
}

/** Gives the claim back after a failed send so a later went-live can retry. */
export async function releaseAnnounce(
  redis: Redis,
  streamId: string,
  channelId: string,
): Promise<void> {
  await redis.del(announceClaimKey(streamId, channelId));
}
