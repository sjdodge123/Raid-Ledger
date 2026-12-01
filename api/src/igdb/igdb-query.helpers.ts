import { Logger } from '@nestjs/common';
import { IGDB_CONFIG, type IgdbApiGame } from './igdb.constants';

const logger = new Logger('IgdbQueryHelpers');

/** Result of an IGDB API query with health tracking info. */
export interface IgdbQueryResult {
  games: IgdbApiGame[];
  callAt: Date;
  success: boolean;
}

function igdbHeaders(clientId: string, token: string) {
  return {
    'Client-ID': clientId,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'text/plain',
  };
}

/**
 * Execute an arbitrary APICALYPSE query against IGDB.
 * @param body - APICALYPSE query body
 * @param clientId - Twitch Client ID
 * @param token - OAuth2 access token
 * @param timeoutMs - Abort after this long (default IGDB_API_TIMEOUT_MS)
 * @returns Query result with health tracking info
 */
export async function executeIgdbQuery(
  body: string,
  clientId: string,
  token: string,
  timeoutMs: number = IGDB_CONFIG.IGDB_API_TIMEOUT_MS,
): Promise<IgdbQueryResult> {
  try {
    const res = await fetch('https://api.igdb.com/v4/games', {
      method: 'POST',
      headers: igdbHeaders(clientId, token),
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text();
      logger.error(`IGDB API error: ${res.status} ${errText}`);
      throw new Error(`IGDB API error ${res.status}: ${res.statusText}`);
    }

    const games = (await res.json()) as IgdbApiGame[];
    return { games, callAt: new Date(), success: true };
  } catch (err) {
    throw Object.assign(err as Error, {
      _igdbCallAt: new Date(),
      _igdbSuccess: false,
    });
  }
}
