import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/**
 * ROK-2420 D1 / W1 — signed, daily-rotating avatar proxy URLs.
 *
 * `e` is the end of the NEXT UTC day (epoch seconds), so every URL minted on
 * one UTC day is identical (browser cache works) and stays valid for at least
 * 24 h and at most 48 h: a URL minted yesterday is still accepted today.
 * `sig` = base64url HMAC-SHA256(key, "<kind>:<key>:<ver>:<e>"), where the key
 * is HKDF(JWT_SECRET, info "rl-discord-avatar-v1") — no new env var, and a
 * JWT_SECRET rotation (already a session-wide reset) invalidates every URL.
 *
 * Minted at read time only; never stored, never sent to Discord.
 */

const HKDF_INFO = 'rl-discord-avatar-v1';
const KEY_BYTES = 32;
const DAY_SECONDS = 86_400;

/** base64url of a 32-byte HMAC-SHA256 digest: always 43 characters. */
export const AVATAR_SIG_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** `e` is a 10-digit epoch-seconds value (valid until 2286). */
export const AVATAR_EXPIRY_PATTERN = /^\d{10}$/;

/** The fields a signature covers. `size` is NOT signed: it is enumerated. */
export interface AvatarSignatureScope {
  kind: string;
  key: string;
  ver: string;
  e: number;
}

/** Read JWT_SECRET at call time (tests and integration set it per suite). */
function signingKey(): Buffer {
  const base = process.env.JWT_SECRET;
  if (!base) throw new Error('JWT_SECRET is not set');
  return Buffer.from(
    hkdfSync('sha256', base, Buffer.alloc(0), HKDF_INFO, KEY_BYTES),
  );
}

function nowSeconds(now: Date): number {
  return Math.floor(now.getTime() / 1000);
}

/** End of the next UTC day (= start of the day after tomorrow), epoch seconds. */
export function avatarUrlExpiry(now: Date): number {
  const startOfToday =
    Math.floor(nowSeconds(now) / DAY_SECONDS) * DAY_SECONDS;
  return startOfToday + 2 * DAY_SECONDS;
}

/** base64url HMAC over the canonical scope string. */
export function signAvatarScope(scope: AvatarSignatureScope): string {
  return createHmac('sha256', signingKey())
    .update(`${scope.kind}:${scope.key}:${scope.ver}:${scope.e}`)
    .digest('base64url');
}

/**
 * True only when `e` lies in (now, newest expiry the server could have
 * minted] and `sig` matches in constant time. A forged far-future `e` fails
 * the window check before any HMAC work.
 */
export function verifyAvatarSignature(
  scope: AvatarSignatureScope,
  sig: string,
  now: Date,
): boolean {
  if (!AVATAR_SIG_PATTERN.test(sig)) return false;
  if (scope.e <= nowSeconds(now) || scope.e > avatarUrlExpiry(now)) {
    return false;
  }
  const want = Buffer.from(signAvatarScope(scope), 'base64url');
  const got = Buffer.from(sig, 'base64url');
  return got.length === want.length && timingSafeEqual(got, want);
}
