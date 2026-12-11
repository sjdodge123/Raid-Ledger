/**
 * ROK-2411 — pure pieces of the "verify with Twitch" OAuth round trip: the
 * authorize URL, the signed state, the redirect URI and the landing URLs,
 * plus the parser for Twitch's `/oauth2/validate` answer.
 *
 * Nothing here talks to the network or logs.
 */
import { randomBytes } from 'node:crypto';
import type { JwtService } from '@nestjs/jwt';
import {
  TWITCH_LINK_CANCELLED_MESSAGE,
  TWITCH_LINK_TAKEN_MESSAGE,
} from '@raid-ledger/contract';
import { linkErrorQuery } from '../../../auth/link-error-code.helpers';
import {
  signPurposeJwt,
  verifyPurposeJwt,
} from '../../../auth/purpose-jwt.helpers';
import {
  TWITCH_LINK_CALLBACK_PATH,
  twitchLinkRedirectUri,
} from '../../../settings/twitch-redirect-uri.helpers';

/** The redirect URL derivation lives in core (ROK-2415); re-exported here. */
export { TWITCH_LINK_CALLBACK_PATH, twitchLinkRedirectUri };

/**
 * Operator ruling (2026-12-05): the authorize request asks for NO scope.
 * This is the ONE place the scope lives; it is sent as `scope=` (empty).
 */
export const TWITCH_LINK_SCOPE = '';

export const TWITCH_AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize';
export const TWITCH_LINK_STATE_TTL_SECONDS = 600;
/** Redis key prefix of the single-use state seed (`SET NX EX 600`). */
export const TWITCH_LINK_SEED_PREFIX = 'twitch-link-state:';
export const TWITCH_LINK_RESULT_PATH = '/profile/integrations';
export const TWITCH_LINK_RESULT_HASH = '#streaming-links';

/** What the signed state carries: browser binding, seed, who started. */
export interface TwitchLinkState {
  r: string;
  n: string;
  uid: number;
}

export interface TwitchIdentity {
  twitchUserId: string;
  login: string;
}

const STATE_MAX_LENGTH = 2048;
const TWITCH_USER_ID = /^\d{1,20}$/;
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;

/** `https://id.twitch.tv/oauth2/authorize?…` — no scope, consent forced. */
export function buildTwitchAuthorizeUrl(p: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const query = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: 'code',
    scope: TWITCH_LINK_SCOPE,
    state: p.state,
    force_verify: 'true',
  });
  return `${TWITCH_AUTHORIZE_URL}?${query.toString()}`;
}

/** Sign a `twitch-link-state` JWT (10 min) with a fresh single-use seed. */
export function signTwitchLinkState(
  jwt: JwtService,
  p: { r: string; uid: number },
): { state: string; n: string } {
  const n = randomBytes(32).toString('base64url');
  const state = signPurposeJwt(
    jwt,
    'twitch-link-state',
    { r: p.r, n, uid: p.uid },
    TWITCH_LINK_STATE_TTL_SECONDS,
  );
  return { state, n };
}

function claimsOf(jwt: JwtService, token: string): Record<string, unknown> {
  try {
    return verifyPurposeJwt<Record<string, unknown>>(
      jwt,
      'twitch-link-state',
      token,
    );
  } catch {
    return {};
  }
}

/** A valid, unexpired `twitch-link-state` with `r`, `n` and `uid`; else null. */
export function verifyTwitchLinkState(
  jwt: JwtService,
  token: unknown,
): TwitchLinkState | null {
  if (typeof token !== 'string' || !token) return null;
  if (token.length > STATE_MAX_LENGTH) return null;
  const { r, n, uid } = claimsOf(jwt, token);
  if (typeof r !== 'string' || !r || typeof n !== 'string' || !n) return null;
  if (typeof uid !== 'number' || !Number.isSafeInteger(uid) || uid <= 0) {
    return null;
  }
  return { r, n, uid };
}

/** ROK-2448: refusal message → landing code; anything else is `link_failed`. */
const TWITCH_LINK_ERROR_CODES: ReadonlyMap<string, string> = new Map([
  [TWITCH_LINK_TAKEN_MESSAGE, 'twitch_taken'],
  [TWITCH_LINK_CANCELLED_MESSAGE, 'twitch_cancelled'],
]);

/** Success / error landing on the profile's Streaming card (`&code=`, never text). */
export function twitchLinkResultUrl(clientUrl: string, error?: string): string {
  const base = clientUrl.replace(/\/+$/, '');
  const q =
    error === undefined
      ? 'linked=success&provider=twitch'
      : `linked=error&provider=twitch&${linkErrorQuery(error, TWITCH_LINK_ERROR_CODES)}`;
  return `${base}${TWITCH_LINK_RESULT_PATH}?${q}${TWITCH_LINK_RESULT_HASH}`;
}

/**
 * Read Twitch's validate answer. The token must be minted for OUR client;
 * `user_id` numeric (≤20 digits); `login` lower-cased, Twitch's charset.
 */
export function parseTwitchValidation(
  body: unknown,
  clientId: string,
): TwitchIdentity | null {
  if (typeof body !== 'object' || body === null) return null;
  const field = (key: string): unknown => Reflect.get(body, key);
  if (field('client_id') !== clientId) return null;
  const userId = field('user_id');
  if (typeof userId !== 'string' || !TWITCH_USER_ID.test(userId)) return null;
  const rawLogin = field('login');
  if (typeof rawLogin !== 'string') return null;
  const login = rawLogin.toLowerCase();
  if (!TWITCH_LOGIN.test(login)) return null;
  return { twitchUserId: userId, login };
}
