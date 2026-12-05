/**
 * ROK-2410 — who is live on Twitch, as `Map<userId, stream url>`. ONE query
 * per page (key `['plugins','twitch','live']`) shared by every badge and the
 * profile's Twitch icon tint. Signed-out viewers make no request; a response
 * with `enabled:false` (plugin inactive / no credentials) yields an empty map.
 * Refetches every 120 s while the tab is visible, never in the background.
 */
import { useQuery } from '@tanstack/react-query';
import type { TwitchLiveResponse } from '@raid-ledger/contract';
import { useAuth } from '../../hooks/use-auth';
import { fetchTwitchLive } from './stream-links-api';

export const TWITCH_LIVE_KEY = ['plugins', 'twitch', 'live'] as const;
export const TWITCH_LIVE_STALE_MS = 60_000;
export const TWITCH_LIVE_REFETCH_MS = 120_000;

const NOBODY_LIVE: ReadonlyMap<number, string> = new Map();

function toLiveMap(res: TwitchLiveResponse): ReadonlyMap<number, string> {
    if (!res.enabled) return NOBODY_LIVE;
    return new Map(res.data.map((entry) => [entry.userId, entry.url]));
}

/** `active` lets a caller that is not a plugin slot gate the request on the plugin being on. */
export function useTwitchLive(active = true): ReadonlyMap<number, string> {
    const { isAuthenticated } = useAuth();
    const tracking = isAuthenticated && active;
    const { data, isError } = useQuery({
        queryKey: TWITCH_LIVE_KEY,
        queryFn: fetchTwitchLive,
        enabled: tracking,
        staleTime: TWITCH_LIVE_STALE_MS,
        refetchInterval: TWITCH_LIVE_REFETCH_MS,
        refetchIntervalInBackground: false,
        select: toLiveMap,
    });
    // A disabled query still hands back its cache, and a failed refetch keeps
    // the previous map: neither may keep a LIVE badge or tint on screen.
    if (!tracking || isError) return NOBODY_LIVE;
    return data ?? NOBODY_LIVE;
}
