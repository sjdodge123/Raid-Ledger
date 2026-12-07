import { z } from 'zod';

// ============================================================
// Streaming links on profiles + Twitch live badge (ROK-2410)
// ============================================================
// Owned by the `twitch` plugin. Not part of the LedgerLink wire format.
// `normalizeStreamHandle` lives here so the web shows the same message
// before submit that the api enforces.

/** Plugin id of the plugin that owns stream links and live status. */
export const TWITCH_PLUGIN_ID = 'twitch' as const;

export const STREAM_PLATFORMS = ['twitch', 'youtube', 'kick'] as const;
export const StreamPlatformSchema = z.enum(STREAM_PLATFORMS);
export type StreamPlatform = z.infer<typeof StreamPlatformSchema>;

export type NormalizeStreamHandleResult =
  | { ok: true; handle: string }
  | { ok: false; message: string };

const PLATFORM_LABELS: Record<StreamPlatform, string> = {
  twitch: 'Twitch',
  youtube: 'YouTube',
  kick: 'Kick',
};

/** Hosts a pasted channel URL may use, per platform (https only). */
const PLATFORM_HOSTS: Record<StreamPlatform, readonly string[]> = {
  twitch: ['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com'],
  kick: ['kick.com', 'www.kick.com'],
};

/** Twitch login rules; Kick uses the same (UNVERIFIED, spec OQ3). */
const LOGIN_RE = /^[A-Za-z0-9_]{4,25}$/;
const YOUTUBE_HANDLE_RE = /^[A-Za-z0-9._-]{3,30}$/;
const YOUTUBE_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const MAX_INPUT_LENGTH = 200;
const YOUTUBE_LEGACY_MESSAGE = 'Use your @handle or channel link';

function invalid(platform: StreamPlatform): NormalizeStreamHandleResult {
  return {
    ok: false,
    message: `Enter a ${PLATFORM_LABELS[platform]} channel name, like ninja`,
  };
}

/** Path segments of an https URL on the platform's own host, else null. */
function platformUrlSegments(
  platform: StreamPlatform,
  input: string,
): string[] | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return null;
  }
  if (!PLATFORM_HOSTS[platform].includes(url.hostname.toLowerCase())) {
    return null;
  }
  return url.pathname.split('/').filter((s) => s.length > 0);
}

function normalizeLogin(
  platform: 'twitch' | 'kick',
  raw: string,
): NormalizeStreamHandleResult {
  const name = raw.startsWith('@') ? raw.slice(1) : raw;
  return LOGIN_RE.test(name)
    ? { ok: true, handle: name.toLowerCase() }
    : invalid(platform);
}

/** Bare YouTube input: '@handle', 'handle' or a 'UC…' channel id. */
function normalizeYoutubeBare(raw: string): NormalizeStreamHandleResult {
  if (!raw.startsWith('@') && YOUTUBE_CHANNEL_ID_RE.test(raw)) {
    return { ok: true, handle: raw };
  }
  const name = raw.startsWith('@') ? raw.slice(1) : raw;
  return YOUTUBE_HANDLE_RE.test(name)
    ? { ok: true, handle: `@${name}` }
    : invalid('youtube');
}

/** YouTube URL path: /@handle or /channel/UC…; /c/ and /user/ are legacy. */
function normalizeYoutubePath(segments: string[]): NormalizeStreamHandleResult {
  const [first, second] = segments;
  if (first === undefined) return invalid('youtube');
  if (first.startsWith('@')) return normalizeYoutubeBare(first);
  if (first === 'channel' && second !== undefined) {
    return YOUTUBE_CHANNEL_ID_RE.test(second)
      ? { ok: true, handle: second }
      : invalid('youtube');
  }
  if (first === 'c' || first === 'user') {
    return { ok: false, message: YOUTUBE_LEGACY_MESSAGE };
  }
  return invalid('youtube');
}

function normalizeBare(
  platform: StreamPlatform,
  raw: string,
): NormalizeStreamHandleResult {
  return platform === 'youtube'
    ? normalizeYoutubeBare(raw)
    : normalizeLogin(platform, raw);
}

/**
 * Validate a user-typed handle or pasted channel URL and return the canonical
 * stored handle. Accepted: bare handle, '@handle', or an https URL on the
 * platform's own host (first path segment for Twitch/Kick; /@h or
 * /channel/UC… for YouTube). Twitch and Kick handles are stored lowercase;
 * YouTube handles keep their case and a leading '@'; channel ids as-is.
 */
export function normalizeStreamHandle(
  platform: StreamPlatform,
  input: string,
): NormalizeStreamHandleResult {
  const raw = input.trim();
  if (raw.length === 0 || raw.length > MAX_INPUT_LENGTH) {
    return invalid(platform);
  }
  if (!SCHEME_RE.test(raw)) return normalizeBare(platform, raw);
  const segments = platformUrlSegments(platform, raw);
  if (segments === null) return invalid(platform);
  if (platform === 'youtube') return normalizeYoutubePath(segments);
  const [first] = segments;
  return first === undefined ? invalid(platform) : normalizeLogin(platform, first);
}

/**
 * Public https channel URL for a canonical handle (server-built on reads).
 * The handle is one encoded path segment; a YouTube handle's leading '@'
 * stays literal so valid handles produce the same URL as before encoding.
 */
export function buildStreamLinkUrl(
  platform: StreamPlatform,
  handle: string,
): string {
  const seg = encodeURIComponent;
  if (platform === 'twitch') return `https://www.twitch.tv/${seg(handle)}`;
  if (platform === 'kick') return `https://kick.com/${seg(handle)}`;
  return handle.startsWith('@')
    ? `https://www.youtube.com/@${seg(handle.slice(1))}`
    : `https://www.youtube.com/channel/${seg(handle)}`;
}

export const UpsertStreamLinkSchema = z
  .object({
    /** Normalised + validated server-side with normalizeStreamHandle. */
    handle: z.string().trim().min(1).max(MAX_INPUT_LENGTH),
  })
  .strict();
export type UpsertStreamLinkDto = z.infer<typeof UpsertStreamLinkSchema>;

export const StreamLinkSchema = z.object({
  platform: StreamPlatformSchema,
  handle: z.string(),
  /** Built by the server, https only. */
  url: z.url({ protocol: /^https$/ }),
  /** verified_at IS NOT NULL; always false in ROK-2410. */
  verified: z.boolean(),
  /** ISO; null until ROK-2411 verifies. */
  verifiedAt: z.string().datetime().nullable(),
  /** Read-only in ROK-2410; ROK-2412 adds the write path. */
  announceOptIn: z.boolean(),
});
export type StreamLinkDto = z.infer<typeof StreamLinkSchema>;

export const StreamLinksResponseSchema = z.object({
  data: z.array(StreamLinkSchema),
});
export type StreamLinksResponse = z.infer<typeof StreamLinksResponseSchema>;

export const TwitchLiveEntrySchema = z.object({
  userId: z.number().int().positive(),
  /** https://www.twitch.tv/<login from Helix>; https only. */
  url: z.url({ protocol: /^https$/ }),
});
export type TwitchLiveEntry = z.infer<typeof TwitchLiveEntrySchema>;

export const TwitchLiveResponseSchema = z.object({
  /** false = plugin inactive or no credentials; the web renders nothing. */
  enabled: z.boolean(),
  data: z.array(TwitchLiveEntrySchema),
});
export type TwitchLiveResponse = z.infer<typeof TwitchLiveResponseSchema>;
