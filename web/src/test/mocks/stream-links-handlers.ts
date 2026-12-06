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

/** ROK-2411 — Twitch verification routes (register per test with `server.use`). */
export const TWITCH_VERIFY_AVAILABLE_URL = '*/auth/twitch/link/available';
export const TWITCH_VERIFICATION_URL = '*/plugins/twitch/stream-links/me/twitch/verification';

/** A Twitch link verified as `handle` (what the server returns after a verify). */
export function buildVerifiedTwitchLink(handle: string): StreamLinkDto {
    return { ...buildStreamLink('twitch', handle), verified: true, verifiedAt: '2026-12-05T20:00:00.000Z' };
}

/** `GET /auth/twitch/link/available` answering `available`; `calls.count` counts requests. */
export function twitchAvailabilityHandler(available: boolean, calls: { count: number } = { count: 0 }) {
    return http.get(TWITCH_VERIFY_AVAILABLE_URL, () => {
        calls.count += 1;
        return HttpResponse.json({ available });
    });
}
