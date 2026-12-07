/**
 * ROK-2415 — the Twitch OAuth redirect URL the api actually sends to Twitch
 * (`GET /admin/settings/igdb/twitch-redirect-uri` → `{ redirectUri }`), shown
 * on the IGDB / Twitch panel so the admin can paste it into the Twitch
 * console. A core admin route: it answers with the twitch plugin off.
 */
import { useQuery } from '@tanstack/react-query';
import type { TwitchRedirectUriResponseDto } from '@raid-ledger/contract';
import { adminFetch } from './admin-fetch';
import { getAuthToken } from '../use-auth';

export function useTwitchRedirectUri() {
    return useQuery<TwitchRedirectUriResponseDto>({
        queryKey: ['admin', 'twitch', 'redirect-uri'],
        queryFn: () => adminFetch('/admin/settings/igdb/twitch-redirect-uri'),
        enabled: !!getAuthToken(),
        // The server derives this from the saved Discord callback URL, which
        // another admin panel can change. Twitch matches the value exactly, so
        // never show a cached one: refetch every time the panel opens.
        staleTime: 0,
        refetchOnMount: 'always',
    });
}
