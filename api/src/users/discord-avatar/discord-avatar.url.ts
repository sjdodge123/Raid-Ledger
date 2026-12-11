import { createHash } from 'node:crypto';
import { avatarUrlExpiry, signAvatarScope } from './discord-avatar.signer';

/**
 * ROK-2420 D1 — the ONLY place a signed avatar proxy path is built, and the
 * only place the upstream Discord CDN URL is built for the proxy. The CDN URL
 * comes from stored values (validated here), never from request input other
 * than the enumerated `size`.
 */

/** Route prefix; `/avatars/` is the custom-upload static mount (main.ts). */
export const DISCORD_AVATAR_ROUTE = 'discord-avatars';

/**
 * Server-side allowlist of key kinds. `u` = internal `users.id`; `r` = a
 * random Redis reference for authors with no stored row (W6). `signup`/`pug`
 * (W2) are added by S3a together with their producers.
 */
export const DISCORD_AVATAR_KINDS = ['u', 'r'] as const;
export type DiscordAvatarKind = (typeof DISCORD_AVATAR_KINDS)[number];

/** `u` keys: a positive serial id; `r` keys: 128 random bits, base64url. */
const KEY_PATTERNS: Record<DiscordAvatarKind, RegExp> = {
  u: /^[1-9]\d{0,9}$/,
  r: /^[A-Za-z0-9_-]{22}$/,
};

export const DISCORD_AVATAR_SIZES = [32, 64, 128] as const;
export type DiscordAvatarSize = (typeof DISCORD_AVATAR_SIZES)[number];
export const DEFAULT_DISCORD_AVATAR_SIZE: DiscordAvatarSize = 64;

/** `ver` = first 12 hex of sha256(avatar hash). */
export const AVATAR_VER_PATTERN = /^[0-9a-f]{12}$/;

const SNOWFLAKE = /^\d{17,20}$/;
const AVATAR_HASH = /^(a_)?[0-9a-f]{32}$/;
const CDN_ORIGIN = 'https://cdn.discordapp.com';

export function isDiscordAvatarKind(kind: string): kind is DiscordAvatarKind {
  return (DISCORD_AVATAR_KINDS as readonly string[]).includes(kind);
}

export function isValidAvatarKey(
  kind: DiscordAvatarKind,
  key: string,
): boolean {
  return KEY_PATTERNS[kind].test(key);
}

/** Parse the `size` query value; undefined → default, anything else → null. */
export function parseAvatarSize(
  raw: string | undefined,
): DiscordAvatarSize | null {
  if (raw === undefined) return DEFAULT_DISCORD_AVATAR_SIZE;
  return DISCORD_AVATAR_SIZES.find((s) => String(s) === raw) ?? null;
}

/** One-way fingerprint of the avatar hash; changes when the avatar changes. */
export function avatarVersion(hash: string): string {
  return createHash('sha256').update(hash).digest('hex').slice(0, 12);
}

/** A usable Discord pair: snowflake id + global avatar hash, else null. */
export function validDiscordAvatarPair(
  discordId: string | null | undefined,
  hash: string | null | undefined,
): { discordId: string; hash: string } | null {
  if (!discordId || !SNOWFLAKE.test(discordId)) return null;
  if (!hash || !AVATAR_HASH.test(hash)) return null;
  return { discordId, hash };
}

/** Upstream URL: constant host, `.png` always (first frame of `a_`). */
export function discordCdnAvatarUrl(
  pair: { discordId: string; hash: string },
  size: DiscordAvatarSize,
): string {
  return `${CDN_ORIGIN}/avatars/${pair.discordId}/${pair.hash}.png?size=${size}`;
}

/** Signed, API-relative proxy path for one `(kind, key, ver)`. */
export function signedAvatarPath(
  kind: DiscordAvatarKind,
  key: string,
  ver: string,
  opts: { size?: DiscordAvatarSize; now?: Date } = {},
): string {
  const e = avatarUrlExpiry(opts.now ?? new Date());
  const sig = signAvatarScope({ kind, key, ver, e });
  const size = opts.size ?? DEFAULT_DISCORD_AVATAR_SIZE;
  return `/${DISCORD_AVATAR_ROUTE}/${kind}/${key}/${ver}?size=${size}&e=${e}&sig=${sig}`;
}

/**
 * The member builder (D1 "Shared builder"): signed `u/` path, or null for a
 * placeholder (`local:`/`unlinked:`) id, no hash or a non-hash avatar value.
 * Call it only after the endpoint's own access check (mint-time authz).
 */
export function memberDiscordAvatarUrl(
  row: { id: number; discordId: string | null; avatar: string | null },
  opts: { size?: DiscordAvatarSize; now?: Date } = {},
): string | null {
  const pair = validDiscordAvatarPair(row.discordId, row.avatar);
  if (!pair || !Number.isInteger(row.id) || row.id < 1) return null;
  return signedAvatarPath('u', String(row.id), avatarVersion(pair.hash), opts);
}
