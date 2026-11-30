/**
 * ROK-2266 D5 — 429 backoff for the Classic guild fetches. S0 saw ~6% 429s
 * at concurrency 10; the sync retries 3 times (1 s, 2 s, 4 s, or the
 * server's `Retry-After` seconds, capped) and then gives up on the guild
 * until the next run. The delay is injectable so specs never wait.
 */

/** Waits `ms` milliseconds. Specs inject a resolved stub. */
export type DelayFn = (ms: number) => Promise<void>;

/** Retries after the first 429 (D5). */
export const CLASSIC_FETCH_MAX_RETRIES = 3;

/** Base backoff; attempt n waits base × 2^n (1 s, 2 s, 4 s). */
const BASE_BACKOFF_MS = 1_000;

/** A `Retry-After` above this is clamped so one guild cannot stall a run. */
export const MAX_RETRY_AFTER_MS = 30_000;

/** Real timer delay, used outside tests. */
export const realDelay: DelayFn = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** `Retry-After` seconds as ms (clamped), or null when absent/unparsable. */
function retryAfterMs(res: Response): number | null {
  const raw = res.headers.get('retry-after');
  if (raw === null) return null;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(seconds * 1_000, MAX_RETRY_AFTER_MS);
}

/** How long to wait before retry `attempt` (0-based) after `res`. */
export function backoffMs(res: Response, attempt: number): number {
  return retryAfterMs(res) ?? BASE_BACKOFF_MS * 2 ** attempt;
}

/**
 * GET `url` with a bearer token, retrying a 429 up to
 * {@link CLASSIC_FETCH_MAX_RETRIES} times. Returns the first non-429
 * response, or `'rate_limited'` when every attempt answered 429.
 * @param url - Fully built Blizzard URL.
 * @param token - Blizzard OAuth access token.
 * @param delay - Injected wait.
 */
export async function fetchWithBackoff(
  url: string,
  token: string,
  delay: DelayFn,
): Promise<Response | 'rate_limited'> {
  const init = { headers: { Authorization: `Bearer ${token}` } };
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(url, init);
    if (res.status !== 429) return res;
    if (attempt >= CLASSIC_FETCH_MAX_RETRIES) return 'rate_limited';
    await delay(backoffMs(res, attempt));
  }
}
