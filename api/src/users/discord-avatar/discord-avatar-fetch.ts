/**
 * ROK-2420 D1 — the SSRF-safe upstream fetch for the Discord avatar proxy.
 * The URL was built server-side by `discordCdnAvatarUrl` from stored values;
 * it is still re-checked here (defence in depth): https only, exactly
 * `cdn.discordapp.com`, no userinfo or port, an `/avatars/` path. Redirects
 * are never followed, the body is streamed under a 1 MiB cap and the whole
 * request times out after 5 s — one budget shared by both attempts. One retry
 * on a connection-level error; none on a timeout, a non-200 or a 404.
 */

/** Injection token for the HTTP seam (integration specs spy on `request`). */
export const DISCORD_AVATAR_HTTP = Symbol('DISCORD_AVATAR_HTTP');

export interface DiscordAvatarHttp {
  request(url: URL, init: RequestInit): Promise<Response>;
}

/** Default seam: the platform `fetch`. */
export const platformDiscordAvatarHttp: DiscordAvatarHttp = {
  request: (url, init) => fetch(url, init),
};

export const DISCORD_AVATAR_UPSTREAM_HOST = 'cdn.discordapp.com';
export const DISCORD_AVATAR_MAX_BYTES = 1024 * 1024;
export const DISCORD_AVATAR_TIMEOUT_MS = 5_000;

export type DiscordAvatarUpstream =
  | { kind: 'ok'; bytes: Buffer; contentType: string }
  | { kind: 'not_found' }
  | { kind: 'failed' };

const NOT_FOUND: DiscordAvatarUpstream = { kind: 'not_found' };
const FAILED: DiscordAvatarUpstream = { kind: 'failed' };

/** The one shape of URL this fetcher will ever request, else null. */
export function parseDiscordAvatarUpstream(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port)
    return null;
  if (url.hostname !== DISCORD_AVATAR_UPSTREAM_HOST) return null;
  return url.pathname.startsWith('/avatars/') ? url : null;
}

class NetworkError extends Error {}

/**
 * A timeout spent the whole budget, so it is not retried. Checked by `name`,
 * not `instanceof Error`: a `DOMException` from another realm (Node's host
 * realm seen from a vm / jest sandbox) fails `instanceof Error`, which made a
 * timeout look like a network error and get retried.
 */
function isTimeout(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    err.name === 'TimeoutError'
  );
}

/** Stream the body, refusing past the cap without buffering the excess. */
async function readCapped(res: Response): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > DISCORD_AVATAR_MAX_BYTES || !res.body) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.byteLength;
    if (total > DISCORD_AVATAR_MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function send(
  http: DiscordAvatarHttp,
  url: URL,
  signal: AbortSignal,
): Promise<Response> {
  try {
    return await http.request(url, {
      method: 'GET',
      redirect: 'error',
      signal,
    });
  } catch (err) {
    // A hung CDN costs one 5 s budget, not two.
    if (isTimeout(err, signal)) throw err;
    throw new NetworkError();
  }
}

async function fetchOnce(
  http: DiscordAvatarHttp,
  url: URL,
  signal: AbortSignal,
): Promise<DiscordAvatarUpstream> {
  const res = await send(http, url, signal);
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    return res.status === 404 ? NOT_FOUND : FAILED;
  }
  let bytes: Buffer | null;
  try {
    bytes = await readCapped(res);
  } catch {
    return FAILED;
  }
  if (!bytes) return FAILED;
  return {
    kind: 'ok',
    bytes,
    contentType: res.headers.get('content-type') ?? '',
  };
}

/** Fetch one avatar; never throws. */
export async function fetchDiscordAvatar(
  http: DiscordAvatarHttp,
  raw: string,
): Promise<DiscordAvatarUpstream> {
  const url = parseDiscordAvatarUpstream(raw);
  if (!url) return FAILED;
  const signal = AbortSignal.timeout(DISCORD_AVATAR_TIMEOUT_MS);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetchOnce(http, url, signal);
    } catch (err) {
      if (!(err instanceof NetworkError)) return FAILED;
    }
  }
  return FAILED;
}
