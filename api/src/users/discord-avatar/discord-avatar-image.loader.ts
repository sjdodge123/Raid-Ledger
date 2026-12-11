import { Injectable } from '@nestjs/common';
import type {
  DiscordAvatarKind,
  DiscordAvatarSize,
} from './discord-avatar.url';

/**
 * ROK-2420 D1 — the seam between the proxy controller and the image pipeline
 * (Redis byte cache + single-flight, SSRF-safe fetcher, sniff + sharp → webp).
 * The controller hands over only server-derived values: the cache key parts
 * use the CURRENT `ver` from the row, and `upstreamUrl` was built by
 * `discordCdnAvatarUrl` from stored values.
 */
export interface DiscordAvatarImageRequest {
  kind: DiscordAvatarKind;
  key: string;
  /** Current `ver` from the stored hash (not the request's). */
  ver: string;
  size: DiscordAvatarSize;
  upstreamUrl: string;
}

/** `image/webp` bytes, or null when the image is unavailable (→ 404). */
export interface DiscordAvatarImageLoader {
  load(req: DiscordAvatarImageRequest): Promise<Buffer | null>;
}

export const DISCORD_AVATAR_IMAGE_LOADER = Symbol(
  'DISCORD_AVATAR_IMAGE_LOADER',
);

/**
 * Placeholder until the cache/fetch pipeline lands (S1 lane 2): every image
 * is unavailable, so the route answers 404. Nothing mints these URLs yet.
 */
@Injectable()
export class UnavailableDiscordAvatarImageLoader implements DiscordAvatarImageLoader {
  load(): Promise<Buffer | null> {
    return Promise.resolve(null);
  }
}
