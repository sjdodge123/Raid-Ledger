/**
 * ROK-2448: a link landing (`?linked=error` / `?steam=error`) carries a short
 * `code`, never server text, so a crafted link cannot put its own wording in
 * a first-party toast. The web maps each code to fixed copy
 * (`web/src/lib/link-error-copy.ts`) and shows one generic message otherwise.
 */
import { LINK_REQUEST_EXPIRED_MESSAGE } from './link-nonce.service';

export const LINK_ERROR_EXPIRED = 'link_expired';
export const LINK_ERROR_FAILED = 'link_failed';
export const LINK_ERROR_INVALID_STATE = 'link_invalid_state';
export const LINK_ERROR_DISCORD_NOT_CONFIGURED = 'discord_not_configured';
export const LINK_ERROR_STEAM_NOT_CONFIGURED = 'steam_not_configured';

/** Thrown by a link callback whose signed state fails verification. */
export const LINK_STATE_INVALID_MESSAGE = 'Invalid or tampered state parameter';

/** The code for a refusal message; `known` adds a provider's own messages. */
export function linkErrorCode(
  message: string,
  known: ReadonlyMap<string, string> = new Map(),
): string {
  if (message === LINK_REQUEST_EXPIRED_MESSAGE) return LINK_ERROR_EXPIRED;
  if (message === LINK_STATE_INVALID_MESSAGE) return LINK_ERROR_INVALID_STATE;
  return known.get(message) ?? LINK_ERROR_FAILED;
}

/** `code=<code>` for a landing query string. */
export function linkErrorQuery(
  message: string,
  known?: ReadonlyMap<string, string>,
): string {
  return `code=${linkErrorCode(message, known)}`;
}
