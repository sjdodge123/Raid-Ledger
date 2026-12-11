import type {
  DiscordAvatarKind,
  DiscordAvatarSize,
} from './discord-avatar.url';

/**
 * ROK-2420 D1 — the seam between the proxy controller and the image pipeline
 * (`CachedDiscordAvatarImageLoader`: Redis byte cache + single-flight,
 * SSRF-safe fetcher, sniff + sharp → webp). The controller hands over only
 * server-derived values: the cache key parts use the CURRENT `ver` from the
 * row, and `upstreamUrl` was built by `discordCdnAvatarUrl` from stored values.
 */
export interface DiscordAvatarImageRequest {
  kind: DiscordAvatarKind;
  key: string;
  /** Current `ver` from the stored hash (not the request's). */
  ver: string;
  size: DiscordAvatarSize;
  upstreamUrl: string;
}

/**
 * `ok` → 200 webp; `not_found` (Discord 404, negative-cached) → 404;
 * `upstream_error` (timeout, > 1 MiB, bad type/bytes, Discord 5xx) → 502.
 */
export type DiscordAvatarImageResult =
  | { status: 'ok'; bytes: Buffer }
  | { status: 'not_found' }
  | { status: 'upstream_error' };

export interface DiscordAvatarImageLoader {
  load(req: DiscordAvatarImageRequest): Promise<DiscordAvatarImageResult>;
}

export const DISCORD_AVATAR_IMAGE_LOADER = Symbol(
  'DISCORD_AVATAR_IMAGE_LOADER',
);
