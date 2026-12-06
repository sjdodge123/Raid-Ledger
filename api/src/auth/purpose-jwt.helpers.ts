import { createHmac, randomBytes } from 'node:crypto';
import type { JwtService } from '@nestjs/jwt';

/**
 * ROK-1366 D1: every short-lived, single-purpose JWT (magic links, link-start
 * nonces) is signed with a secret derived from JWT_SECRET per purpose. No
 * generic `jwtService.verify()` — the JwtStrategy, the WS gateways, the OAuth
 * link hops — can ever accept one, and binding a nonce to a provider is a
 * signature failure rather than a branch someone could get wrong.
 */
export type JwtPurpose =
  | 'magic-link'
  | 'discord-signin'
  | 'link-nonce:discord'
  | 'link-nonce:steam'
  | 'link-nonce:google'
  // ROK-2411: the signed-in Profile Twitch verify (rl_link_twitch).
  | 'link-nonce:twitch'
  // ROK-2371: the Google sign-in / link OAuth round-trip state.
  | 'google-signin-state'
  // ROK-2411: the Twitch verify OAuth round-trip state.
  | 'twitch-link-state';

/** HMAC-SHA256(baseSecret, "rl-jwt-purpose:<purpose>"), hex-encoded. */
export function derivePurposeSecret(
  baseSecret: string,
  purpose: JwtPurpose,
): string {
  return createHmac('sha256', baseSecret)
    .update(`rl-jwt-purpose:${purpose}`)
    .digest('hex');
}

/** Read JWT_SECRET at call time (tests and integration set it per suite). */
function purposeSecret(purpose: JwtPurpose): string {
  const base = process.env.JWT_SECRET;
  if (!base) throw new Error('JWT_SECRET is not set');
  return derivePurposeSecret(base, purpose);
}

/** Random `jti` bytes: 9 bytes → 12 base64url chars (keeps AC1's length cap). */
const JTI_BYTES = 9;

/**
 * Sign `payload` for `purpose`. `expiresIn` is seconds or a vercel/ms span.
 * Every token carries a random `jti`, so two mints for the same user in the
 * same second are never byte-identical — single-use consumption hashes the
 * whole token, and identical tokens would spend each other.
 */
export function signPurposeJwt(
  jwt: JwtService,
  purpose: JwtPurpose,
  payload: Record<string, unknown>,
  expiresIn: number | `${number}${'s' | 'm' | 'h'}`,
): string {
  return jwt.sign(payload, {
    secret: purposeSecret(purpose),
    expiresIn,
    jwtid: randomBytes(JTI_BYTES).toString('base64url'),
  });
}

/** Verify a `purpose` token. Throws (jsonwebtoken errors) on any failure. */
export function verifyPurposeJwt<T extends object>(
  jwt: JwtService,
  purpose: JwtPurpose,
  token: string,
): T {
  return jwt.verify<T>(token, { secret: purposeSecret(purpose) });
}
