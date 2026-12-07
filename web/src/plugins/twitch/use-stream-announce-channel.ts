/**
 * ROK-2415 — the go-live channel setting:
 * `GET`/`PUT /plugins/twitch/admin/stream-announce-channel` → `{ channelId }`.
 * The selector's None option arrives as `''` and is sent as `null`, which
 * clears the setting (no channel → no go-live posts).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { StreamAnnounceChannelResponseDto, StreamAnnounceChannelUpdateDto } from '@raid-ledger/contract';
import { adminFetch } from '../../hooks/admin/admin-fetch';
import { getAuthToken } from '../../hooks/use-auth';

const PATH = '/plugins/twitch/admin/stream-announce-channel';
export const STREAM_ANNOUNCE_CHANNEL_KEY = ['admin', 'twitch', 'stream-announce-channel'] as const;

export function useStreamAnnounceChannel() {
    const queryClient = useQueryClient();
    const channel = useQuery<StreamAnnounceChannelResponseDto>({
        queryKey: STREAM_ANNOUNCE_CHANNEL_KEY,
        queryFn: () => adminFetch(PATH),
        enabled: !!getAuthToken(),
        staleTime: 30_000,
    });
    const setChannel = useMutation<unknown, Error, string>({
        mutationFn: (channelId) => {
            const body: StreamAnnounceChannelUpdateDto = { channelId: channelId === '' ? null : channelId };
            return adminFetch(PATH, { method: 'PUT', body: JSON.stringify(body) }, 'Failed to update stream announcements channel');
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: STREAM_ANNOUNCE_CHANNEL_KEY }),
    });
    return { channel, setChannel };
}
