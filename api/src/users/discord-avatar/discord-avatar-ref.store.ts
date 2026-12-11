import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { avatarUrlExpiry } from './discord-avatar.signer';
import {
  avatarVersion,
  signedAvatarPath,
  validDiscordAvatarPair,
  type DiscordAvatarSize,
} from './discord-avatar.url';

/**
 * ROK-2420 W6 — `r/` kind: Discord authors with no stored row (live
 * channel-mirror messages). A random 128-bit ref maps to `{discordId, hash}`
 * in Redis with TTL = the signature's expiry, so nothing reversible is in the
 * URL and the entry dies with the URL. The same pair reuses its ref for the
 * rest of the UTC day (index key), so the URL is stable per day like `u/`.
 */

const REF_PREFIX = 'discord-avatar:v1:ref:';
const INDEX_PREFIX = 'discord-avatar:v1:ref-of:';

interface StoredPair {
  discordId: string;
  hash: string;
}

@Injectable()
export class DiscordAvatarRefStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Signed `r/` path for a rowless author, or null when the pair is unusable. */
  async mint(
    discordId: string | null,
    hash: string | null,
    opts: { size?: DiscordAvatarSize; now?: Date } = {},
  ): Promise<string | null> {
    const pair = validDiscordAvatarPair(discordId, hash);
    if (!pair) return null;
    const now = opts.now ?? new Date();
    const e = avatarUrlExpiry(now);
    const ttl = e - Math.floor(now.getTime() / 1000);
    const ref = await this.refFor(pair, e, ttl);
    return signedAvatarPath('r', ref, avatarVersion(pair.hash), {
      ...opts,
      now,
    });
  }

  /** The stored pair for a ref, re-validated; null when unknown or expired. */
  async get(ref: string): Promise<StoredPair | null> {
    const raw = await this.redis.get(`${REF_PREFIX}${ref}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredPair> | null;
      return validDiscordAvatarPair(parsed?.discordId, parsed?.hash);
    } catch {
      return null;
    }
  }

  /**
   * The ref is written BEFORE the day index, so a failed write can never
   * leave an index pointing at a missing ref (which would 404 every `r/` URL
   * for that author until `e`). A minter that loses the NX race drops its own
   * fresh ref and returns the winner's.
   */
  private async refFor(pair: StoredPair, e: number, ttl: number) {
    const indexKey = `${INDEX_PREFIX}${pair.discordId}:${pair.hash}:${e}`;
    const fresh = await this.store(
      randomBytes(16).toString('base64url'),
      pair,
      ttl,
    );
    const set = await this.redis.set(indexKey, fresh, 'EX', ttl, 'NX');
    if (set === 'OK') return fresh;
    const winner = await this.redis.get(indexKey);
    if (!winner) return fresh;
    await this.redis.del(`${REF_PREFIX}${fresh}`);
    return winner;
  }

  private async store(ref: string, pair: StoredPair, ttl: number) {
    await this.redis.set(
      `${REF_PREFIX}${ref}`,
      JSON.stringify(pair),
      'EX',
      ttl,
    );
    return ref;
  }
}
