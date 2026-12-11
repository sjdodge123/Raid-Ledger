/**
 * ROK-2420 S2 — API-relative image URL normalisation.
 *
 * The api returns some image URLs as paths relative to the API origin (the
 * signed Discord avatar proxy, `/discord-avatars/...`). The web app is served
 * from a different origin in dev and behind `/api` in production, so those
 * paths must be prefixed with `API_BASE_URL` — the same way a custom upload
 * (`/avatars/...`) is prefixed in `resolveAvatar`. Absolute URLs and any other
 * value pass through unchanged, so the function is idempotent.
 */
import { API_BASE_URL } from './config';

/** Path prefixes the api serves images from, relative to `API_BASE_URL`. */
const API_IMAGE_PATH_PREFIXES: readonly string[] = ['/discord-avatars/'];

/** Prefix `API_BASE_URL` onto an API-relative image path; null for an empty value. */
export function resolveApiImageUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    return API_IMAGE_PATH_PREFIXES.some((prefix) => url.startsWith(prefix)) ? `${API_BASE_URL}${url}` : url;
}
