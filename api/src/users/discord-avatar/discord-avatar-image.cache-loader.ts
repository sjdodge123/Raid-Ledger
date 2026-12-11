import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { encodeDiscordAvatar } from './discord-avatar-encode';
import {
  DISCORD_AVATAR_HTTP,
  fetchDiscordAvatar,
  type DiscordAvatarHttp,
} from './discord-avatar-fetch';
import type {
  DiscordAvatarImageLoader,
  DiscordAvatarImageRequest,
  DiscordAvatarImageResult,
} from './discord-avatar-image.loader';

export const AVATAR_BYTES_TTL_S = 7 * 24 * 60 * 60;
export const AVATAR_NEGATIVE_TTL_S = 60 * 60;

const NOT_FOUND: DiscordAvatarImageResult = { status: 'not_found' };
const UPSTREAM_ERROR: DiscordAvatarImageResult = { status: 'upstream_error' };

/** Server-derived cache key: (kind, key, CURRENT ver, size) — nothing else. */
export function avatarCacheKey(req: DiscordAvatarImageRequest): string {
  return `discord-avatar:v1:${req.kind}:${req.key}:${req.ver}:${req.size}`;
}

/**
 * ROK-2420 D1 — Redis cache in front of the upstream fetch. Bytes are stored
 * base64 (webp, `EX` 7 days) only after the sniff + re-encode; a Discord 404
 * is negative-cached 1 h (`…:neg`); any other failure caches nothing. One
 * in-process promise per key (single-flight), so concurrent first requests
 * reach Discord once.
 */
@Injectable()
export class CachedDiscordAvatarImageLoader implements DiscordAvatarImageLoader {
  private readonly inflight = new Map<
    string,
    Promise<DiscordAvatarImageResult>
  >();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(DISCORD_AVATAR_HTTP) private readonly http: DiscordAvatarHttp,
  ) {}

  load(req: DiscordAvatarImageRequest): Promise<DiscordAvatarImageResult> {
    const key = avatarCacheKey(req);
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const run = this.lookup(key, req).finally(() => this.inflight.delete(key));
    this.inflight.set(key, run);
    return run;
  }

  private async lookup(
    key: string,
    req: DiscordAvatarImageRequest,
  ): Promise<DiscordAvatarImageResult> {
    const cached = await this.redis.get(key);
    if (cached) return { status: 'ok', bytes: Buffer.from(cached, 'base64') };
    if ((await this.redis.exists(`${key}:neg`)) > 0) return NOT_FOUND;
    return this.fill(key, req);
  }

  private async fill(
    key: string,
    req: DiscordAvatarImageRequest,
  ): Promise<DiscordAvatarImageResult> {
    const upstream = await fetchDiscordAvatar(this.http, req.upstreamUrl);
    if (upstream.kind === 'not_found') {
      await this.redis.set(`${key}:neg`, '1', 'EX', AVATAR_NEGATIVE_TTL_S);
      return NOT_FOUND;
    }
    if (upstream.kind === 'failed') return UPSTREAM_ERROR;
    const webp = await encodeDiscordAvatar(
      upstream.bytes,
      upstream.contentType,
      req.size,
    );
    if (!webp) return UPSTREAM_ERROR;
    await this.redis.set(
      key,
      webp.toString('base64'),
      'EX',
      AVATAR_BYTES_TTL_S,
    );
    return { status: 'ok', bytes: webp };
  }
}
