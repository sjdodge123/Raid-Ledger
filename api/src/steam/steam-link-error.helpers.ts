/**
 * ROK-2448: the Steam link refusals a landing can name. The callback 302s
 * with `?steam=error&code=<code>` (`linkErrorQuery`), never this text; the
 * web maps the code to its fixed copy (`web/src/lib/link-error-copy.ts`).
 */
export const STEAM_LINK_TAKEN_MESSAGE =
  'This Steam account is already linked to another user';

/** Refusal message → landing code; anything else is `link_failed`. */
export const STEAM_LINK_ERROR_CODES: ReadonlyMap<string, string> = new Map([
  [STEAM_LINK_TAKEN_MESSAGE, 'steam_taken'],
]);
