import { safeReturnPath } from './safe-return-path';
import { safeSessionGetItem, safeSessionRemoveItem, safeSessionSetItem } from './safe-storage';

const AUTH_REDIRECT_KEY = 'authRedirect';
const AUTH_REDIRECT_SAVED_AT_KEY = 'authRedirectSavedAt';

/**
 * How long a saved post-sign-in destination stays usable.
 *
 * A UX choice: a deep link saved before a sign-in that the user abandons
 * should not hijack an unrelated sign-in much later in the same tab. It is
 * deliberately NOT coupled to the magic-link token lifetime; change either
 * independently.
 */
export const AUTH_REDIRECT_TTL_MS = 15 * 60 * 1000;

/**
 * How far in the future a save time may sit and still count: absorbs a small
 * backwards wall-clock step (e.g. an NTP correction) between save and consume.
 */
export const AUTH_REDIRECT_CLOCK_SKEW_MS = 5000;

/**
 * Save the intended destination for post-login redirect.
 * The path is stored raw; its save time goes in a sibling key.
 */
export function saveAuthRedirect(path: string): void {
    safeSessionSetItem(AUTH_REDIRECT_KEY, path);
    safeSessionSetItem(AUTH_REDIRECT_SAVED_AT_KEY, String(Date.now()));
}

/**
 * Get and clear the saved auth redirect.
 * Both keys are always removed. Returns null when nothing is saved or the
 * entry is expired: a missing or unparseable save time, one more than
 * AUTH_REDIRECT_CLOCK_SKEW_MS in the future, or one older than the TTL.
 * ROK-1757: the value is also run through safeReturnPath, so only a
 * same-origin relative path ever reaches navigate() — a full URL, a
 * protocol-relative `//host` or a backslash variant returns null.
 */
export function consumeAuthRedirect(): string | null {
    const redirect: string | null = safeSessionGetItem(AUTH_REDIRECT_KEY);
    const savedAtRaw: string | null = safeSessionGetItem(AUTH_REDIRECT_SAVED_AT_KEY);
    safeSessionRemoveItem(AUTH_REDIRECT_KEY);
    safeSessionRemoveItem(AUTH_REDIRECT_SAVED_AT_KEY);
    if (!redirect || savedAtRaw === null) return null;
    const savedAt = Number(savedAtRaw);
    if (!Number.isFinite(savedAt)) return null;
    const age = Date.now() - savedAt;
    return age >= -AUTH_REDIRECT_CLOCK_SKEW_MS && age <= AUTH_REDIRECT_TTL_MS ? safeReturnPath(redirect) : null;
}

/**
 * ROK-2430: forget a saved post-sign-in destination without reading it.
 * Called on sign-out, so a deep link saved by one viewer cannot steer the
 * next viewer's sign-in in the same tab.
 */
export function clearAuthRedirect(): void {
    safeSessionRemoveItem(AUTH_REDIRECT_KEY);
    safeSessionRemoveItem(AUTH_REDIRECT_SAVED_AT_KEY);
}
