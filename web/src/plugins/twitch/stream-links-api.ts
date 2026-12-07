/**
 * ROK-2410 — fetchers for the twitch plugin's stream-link routes
 * (`/plugins/twitch/stream-links/...`, all JWT). Reads and the upsert are
 * validated with the contract schemas; a 400 rejects with the server's own
 * message (fetchApi puts it on `Error.message`).
 */
import {
    StreamLinkSchema,
    TwitchVerifyAvailabilitySchema,
    StreamLinksResponseSchema,
    TwitchLiveResponseSchema,
    type StreamLinkDto,
    type StreamLinksResponse,
    type StreamPlatform,
    type TwitchLiveResponse,
    type TwitchVerifyAvailabilityDto,
    type UpdateTwitchAnnounceOptInDto,
} from '@raid-ledger/contract';
import { fetchApi } from '../../lib/api-client';

/** Whose links: the signed-in viewer (`'me'`) or a member by id. */
export type StreamLinksTarget = number | 'me';

const BASE = '/plugins/twitch/stream-links';

function listPath(target: StreamLinksTarget): string {
    return target === 'me' ? `${BASE}/me` : `${BASE}/users/${target}`;
}

export async function fetchStreamLinks(target: StreamLinksTarget): Promise<StreamLinksResponse> {
    return fetchApi(listPath(target), {}, StreamLinksResponseSchema);
}

/** The server normalises the handle (a pasted URL becomes the bare name) and returns the stored row. */
export async function putStreamLink(platform: StreamPlatform, handle: string): Promise<StreamLinkDto> {
    return fetchApi(`${BASE}/me/${platform}`, { method: 'PUT', body: JSON.stringify({ handle }) }, StreamLinkSchema);
}

/** 204 — removes the viewer's link for that platform. */
export async function deleteStreamLink(platform: StreamPlatform): Promise<void> {
    await fetchApi<void>(`${BASE}/me/${platform}`, { method: 'DELETE' });
}

/** `GET /plugins/twitch/live` (JWT) — who is live right now; `enabled:false` when live tracking is off. */
export async function fetchTwitchLive(): Promise<TwitchLiveResponse> {
    return fetchApi('/plugins/twitch/live', {}, TwitchLiveResponseSchema);
}

/** ROK-2411 — `GET /auth/twitch/link/available` (JWT): can this instance verify a Twitch channel right now? */
export async function fetchTwitchVerifyAvailability(): Promise<TwitchVerifyAvailabilityDto> {
    return fetchApi('/auth/twitch/link/available', {}, TwitchVerifyAvailabilitySchema);
}

/** ROK-2411 — 204: clears the viewer's Twitch verification and keeps the handle (idempotent). */
export async function deleteTwitchVerification(): Promise<void> {
    await fetchApi<void>(`${BASE}/me/twitch/verification`, { method: 'DELETE' });
}

/** ROK-2412 — turn the viewer's go-live announcements on/off; answers the Twitch link (409 when unverified). */
export async function putTwitchAnnounceOptIn(announceOptIn: boolean): Promise<StreamLinkDto> {
    const body: UpdateTwitchAnnounceOptInDto = { announceOptIn };
    return fetchApi(`${BASE}/me/twitch/announce`, { method: 'PUT', body: JSON.stringify(body) }, StreamLinkSchema);
}
