/**
 * ROK-2412 — the go-live announcement opt-in write:
 * `PUT /plugins/twitch/stream-links/me/twitch/announce` `{ announceOptIn }` →
 * the Twitch link. On success the viewer's stream-links entry gets the new row
 * at once, then every stream-links entry is refetched. A failure rejects with
 * the server's message (fetchApi puts it on `Error.message`).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { StreamLinkDto, StreamLinksResponse } from '@raid-ledger/contract';
import { putTwitchAnnounceOptIn } from './stream-links-api';
import { STREAM_LINKS_KEY, streamLinksKey } from './use-stream-links';

function withLink(prev: StreamLinksResponse | undefined, link: StreamLinkDto): StreamLinksResponse | undefined {
    if (!prev) return prev;
    return { ...prev, data: prev.data.map((l) => (l.platform === link.platform ? link : l)) };
}

export function useTwitchAnnounceOptIn() {
    const queryClient = useQueryClient();
    return useMutation<StreamLinkDto, Error, boolean>({
        mutationFn: (announceOptIn) => putTwitchAnnounceOptIn(announceOptIn),
        onSuccess: (link) => {
            queryClient.setQueryData<StreamLinksResponse>(streamLinksKey('me'), (prev) => withLink(prev, link));
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: STREAM_LINKS_KEY }),
    });
}
