/**
 * ROK-2410 — Helix Get Streams, batched: ≤100 values per request, one
 * repeated query param per value (never comma-joined), sequential requests,
 * 8 s timeout and one retry on a network error or abort each. A 401 drops the
 * token, mints once and retries that batch once; anything else non-2xx (429
 * included) fails the batch.
 */
import { z } from 'zod';
import {
  HELIX_BATCH_SIZE,
  HELIX_STREAMS_URL,
  HELIX_TIMEOUT_MS,
} from './twitch-live.constants';
import type { TwitchAppAuth } from './twitch-app-token.service';

/** The slice of TwitchAppTokenService a Helix call needs. */
export interface HelixTokenSource {
  getAuth(): Promise<TwitchAppAuth>;
  invalidate(): void;
}

const HelixStreamSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  user_login: z.string(),
  user_name: z.string(),
  game_id: z.string().catch(''),
  game_name: z.string().catch(''),
  title: z.string().catch(''),
  type: z.string(),
  started_at: z.string(),
});
export type HelixStream = z.infer<typeof HelixStreamSchema>;

const HelixStreamsResponseSchema = z.object({
  data: z.array(HelixStreamSchema),
});

/** Dedupe, then cut into chunks of at most `HELIX_BATCH_SIZE`. */
export function chunkValues(values: readonly string[]): string[][] {
  const unique = [...new Set(values)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += HELIX_BATCH_SIZE) {
    chunks.push(unique.slice(i, i + HELIX_BATCH_SIZE));
  }
  return chunks;
}

/** Every request URL for these ids and logins: id batches first, then logins. */
export function buildStreamsUrls(
  twitchUserIds: readonly string[],
  logins: readonly string[],
): string[] {
  const toUrl = (param: string, chunk: string[]): string => {
    const params = new URLSearchParams();
    for (const value of chunk) params.append(param, value);
    params.append('first', String(HELIX_BATCH_SIZE));
    return `${HELIX_STREAMS_URL}?${params.toString()}`;
  };
  return [
    ...chunkValues(twitchUserIds).map((c) => toUrl('user_id', c)),
    ...chunkValues(logins.map((l) => l.toLowerCase())).map((c) =>
      toUrl('user_login', c),
    ),
  ];
}

function requestOnce(url: string, auth: TwitchAppAuth): Promise<Response> {
  return fetch(url, {
    headers: {
      'Client-Id': auth.clientId,
      Authorization: `Bearer ${auth.token}`,
    },
    signal: AbortSignal.timeout(HELIX_TIMEOUT_MS),
  });
}

/** One retry on a network error or timeout; HTTP statuses are not retried here. */
async function requestWithRetry(
  url: string,
  auth: TwitchAppAuth,
): Promise<Response> {
  try {
    return await requestOnce(url, auth);
  } catch {
    return requestOnce(url, auth);
  }
}

/** One batch; a 401 re-mints the token and retries once. Live streams only. */
export async function fetchStreamsBatch(
  url: string,
  tokens: HelixTokenSource,
): Promise<HelixStream[]> {
  let res = await requestWithRetry(url, await tokens.getAuth());
  if (res.status === 401) {
    tokens.invalidate();
    res = await requestWithRetry(url, await tokens.getAuth());
  }
  if (!res.ok) throw new Error(`Helix streams request failed: ${res.status}`);
  const body = HelixStreamsResponseSchema.parse(await res.json());
  return body.data.filter((s) => s.type === 'live');
}

/** Every batch in sequence; the first failing batch fails the whole call. */
export async function fetchLiveStreams(
  twitchUserIds: readonly string[],
  logins: readonly string[],
  tokens: HelixTokenSource,
): Promise<HelixStream[]> {
  const streams: HelixStream[] = [];
  for (const url of buildStreamsUrls(twitchUserIds, logins)) {
    streams.push(...(await fetchStreamsBatch(url, tokens)));
  }
  return streams;
}
