/**
 * ROK-2448: a link landing (`?linked=error` / `?steam=error`) carries a short
 * `code`, never server text, so a crafted link cannot put its own wording in
 * a first-party toast. The web maps each code to fixed copy
 * (`web/src/lib/link-error-copy.ts`) and shows one generic message otherwise.
 */
import { LINK_REQUEST_EXPIRED_MESSAGE } from './link-nonce.service';

export const LINK_ERROR_EXPIRED = 'link_expired';
export const LINK_ERROR_FAILED = 'link_failed';
export const LINK_ERROR_NOT_CONFIGURED = 'not_configured';

/** The code for a refusal message; `known` adds a provider's own messages. */
export function linkErrorCode(
  message: string,
  known: ReadonlyMap<string, string> = new Map(),
): string {
  if (message === LINK_REQUEST_EXPIRED_MESSAGE) return LINK_ERROR_EXPIRED;
  return known.get(message) ?? LINK_ERROR_FAILED;
}

/** `code=<code>` for a landing query string. */
export function linkErrorQuery(
  message: string,
  known?: ReadonlyMap<string, string>,
): string {
  return `code=${linkErrorCode(message, known)}`;
}
