/** ROK-2410 — MSW routes for the twitch plugin's stream links (default: nobody has links). */
import { http, HttpResponse } from 'msw';
import { buildStreamLinkUrl, type StreamLinkDto, type StreamPlatform } from '@raid-ledger/contract';

export const STREAM_LINKS_ME_URL = '*/plugins/twitch/stream-links/me';
export const STREAM_LINKS_USER_URL = '*/plugins/twitch/stream-links/users/:userId';
export const STREAM_LINK_WRITE_URL = '*/plugins/twitch/stream-links/me/:platform';

/** One stored link with its server-built URL. */
export function buildStreamLink(platform: StreamPlatform, handle: string): StreamLinkDto {
    return {
        platform, handle, url: buildStreamLinkUrl(platform, handle),
        verified: false, verifiedAt: null, announceOptIn: false,
    };
}

export const streamLinksHandlers = [
    http.get(STREAM_LINKS_ME_URL, () => HttpResponse.json({ data: [] })),
    http.get(STREAM_LINKS_USER_URL, () => HttpResponse.json({ data: [] })),
];
