/**
 * ROK-2411 — Twitch channel verification hooks. Availability is asked only
 * while the twitch plugin is active (inactive → no request, no button). Unlink
 * (`DELETE …/me/twitch/verification`) works whatever the plugin or credential
 * state, and refreshes every stream-links entry. Start is the shared
 * nonce-hop flow, `useLinkStart('twitch')`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { useLinkStart } from '../../hooks/use-link-start';
import { usePluginStore } from '../../stores/plugin-store';
import { deleteTwitchVerification, fetchTwitchVerifyAvailability } from './stream-links-api';
import { STREAM_LINKS_KEY } from './use-stream-links';

export const TWITCH_VERIFY_AVAILABLE_KEY = ['plugins', 'twitch', 'verify-available'] as const;

/** True only when the plugin is active AND the server says verification can run. */
export function useTwitchVerifyAvailable(): boolean {
    const pluginOn = usePluginStore((s) => s.activeSlugs.has(TWITCH_PLUGIN_ID));
    const query = useQuery({
        queryKey: TWITCH_VERIFY_AVAILABLE_KEY,
        queryFn: fetchTwitchVerifyAvailability,
        enabled: pluginOn,
        staleTime: 60_000,
    });
    return pluginOn && query.data?.available === true;
}

export function useUnverifyTwitch() {
    const queryClient = useQueryClient();
    return useMutation<void, Error, void>({
        mutationFn: () => deleteTwitchVerification(),
        onSettled: () => queryClient.invalidateQueries({ queryKey: STREAM_LINKS_KEY }),
    });
}

/** POST /auth/twitch/link/start, then the browser leaves for the nonce hop. */
export function useTwitchVerifyStart() {
    return useLinkStart('twitch');
}
