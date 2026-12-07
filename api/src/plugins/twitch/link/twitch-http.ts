/**
 * ROK-2411 — the ONLY place a Twitch user token exists (spec "API Changes"
 * 3, steps 7–10). One function exchanges the code, validates the token,
 * revokes it best effort and returns only `{ twitchUserId, login }`.
 *
 * The code, the access token and the refresh token never leave
 * `verifyTwitchCode`: never returned, stored, logged, or put in an error
 * message. The exchange response is read for `access_token` only. Errors
 * thrown from here are `TwitchHttpError` with a fixed message and a status.
 *
 * Uses the global `fetch` (integration tests spy on it). 8 s timeout, no
 * retry — a code is single-use.
 */
import { Logger } from '@nestjs/common';
import {
  parseTwitchValidation,
  type TwitchIdentity,
} from './twitch-link-oauth.helpers';

export const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const TWITCH_VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';
export const TWITCH_REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke';
const TIMEOUT_MS = 8000;

export type TwitchHttpStep = 'exchange' | 'validate' | 'revoke';

/** A failed step. Message and fields carry no token, code or body. */
export class TwitchHttpError extends Error {
  constructor(
    readonly step: TwitchHttpStep,
    readonly status: string,
  ) {
    super(`twitch http ${step} failed`);
    this.name = 'TwitchHttpError';
  }
}

export interface TwitchAppCredentials {
  clientId: string;
  clientSecret: string;
}

const logger = new Logger('TwitchLink');

function failureStatus(err: unknown): string {
  if (err instanceof Error && err.name === 'TimeoutError') return 'timeout';
  if (err instanceof Error && err.name === 'AbortError') return 'timeout';
  return 'network';
}

/** One request with the timeout; a thrown fetch becomes a step error. */
async function send(
  step: TwitchHttpStep,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new TwitchHttpError(step, failureStatus(err));
  }
}

function formPost(form: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  };
}

async function readAccessToken(res: Response): Promise<string> {
  const body: unknown = await res.json().catch(() => null);
  const token: unknown =
    typeof body === 'object' && body !== null
      ? Reflect.get(body, 'access_token')
      : undefined;
  if (typeof token !== 'string' || !token) {
    throw new TwitchHttpError('exchange', 'malformed');
  }
  return token;
}

async function exchange(
  creds: TwitchAppCredentials,
  code: string,
  redirectUri: string,
): Promise<string> {
  const res = await send(
    'exchange',
    TWITCH_TOKEN_URL,
    formPost({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  );
  if (!res.ok) throw new TwitchHttpError('exchange', String(res.status));
  return readAccessToken(res);
}

async function validate(
  clientId: string,
  token: string,
): Promise<TwitchIdentity> {
  const res = await send('validate', TWITCH_VALIDATE_URL, {
    method: 'GET',
    headers: { Authorization: `OAuth ${token}` },
  });
  if (!res.ok) throw new TwitchHttpError('validate', String(res.status));
  const body: unknown = await res.json().catch(() => null);
  const identity = parseTwitchValidation(body, clientId);
  if (!identity) throw new TwitchHttpError('validate', 'invalid');
  return identity;
}

/** Best effort: a failure is logged by status and otherwise ignored. */
async function revoke(clientId: string, token: string): Promise<void> {
  try {
    const res = await send(
      'revoke',
      TWITCH_REVOKE_URL,
      formPost({ client_id: clientId, token }),
    );
    if (!res.ok) logger.warn(`twitch-link revoke failed status=${res.status}`);
  } catch (err) {
    const status = err instanceof TwitchHttpError ? err.status : 'network';
    logger.warn(`twitch-link revoke failed status=${status}`);
  }
}

/**
 * Code → user token → `{ twitchUserId, login }`; the token is revoked
 * (best effort) whether or not validation passed, then dropped.
 */
export async function verifyTwitchCode(
  creds: TwitchAppCredentials,
  code: string,
  redirectUri: string,
): Promise<TwitchIdentity> {
  const token = await exchange(creds, code, redirectUri);
  try {
    return await validate(creds.clientId, token);
  } finally {
    await revoke(creds.clientId, token);
  }
}
