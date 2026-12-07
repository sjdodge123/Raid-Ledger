/**
 * AI Suggestions API client (ROK-931).
 *
 * `GET /lineups/:id/suggestions` returns 503 when no LLM provider is
 * configured — the hook layer translates that into a typed
 * `unavailable: true` surface instead of a thrown Error. Everything
 * else (200 / 404 / 409 / network failure) passes through the normal
 * `fetchApi` path.
 */
import type { AiSuggestionsResponseDto } from '@raid-ledger/contract';
import { fetchWithAuth } from './fetch-api';

export interface AiSuggestionsSuccess {
  kind: 'ok';
  data: AiSuggestionsResponseDto;
}
export interface AiSuggestionsUnavailable {
  kind: 'unavailable';
}
export type AiSuggestionsResult =
  | AiSuggestionsSuccess
  | AiSuggestionsUnavailable;

export interface GetAiSuggestionsParams {
  /** When true, the request includes `?personalize=me`. */
  personalize?: boolean;
}

export async function getAiSuggestions(
  lineupId: number,
  params: GetAiSuggestionsParams = {},
): Promise<AiSuggestionsResult> {
  const query = params.personalize ? '?personalize=me' : '';
  const response = await fetchWithAuth(
    `/lineups/${lineupId}/suggestions${query}`,
  );

  // 503 = no LLM provider; 403 = the AI plugin was switched off while this
  // tab was open (PluginActiveGuard, ROK-2399). Both mean "unavailable".
  if (response.status === 503 || response.status === 403) {
    return { kind: 'unavailable' };
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: 'Request failed' }));
    throw new Error(
      body.message ? String(body.message) : `HTTP ${response.status}`,
    );
  }
  const data = (await response.json()) as AiSuggestionsResponseDto;
  return { kind: 'ok', data };
}
