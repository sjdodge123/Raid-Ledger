/**
 * ROK-2410 — TanStack Query hooks for stream links. Signed-out viewers make
 * no request (the routes are JWT-only and the surfaces render nothing).
 * Mutations invalidate every `['plugins','twitch','stream-links', …]` entry,
 * so the editor (`'me'`) and the header icons (numeric id) both refresh.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { StreamLinkDto, StreamLinksResponse, StreamPlatform } from '@raid-ledger/contract';
import { useAuth } from '../../hooks/use-auth';
import { deleteStreamLink, fetchStreamLinks, putStreamLink, type StreamLinksTarget } from './stream-links-api';

export const STREAM_LINKS_KEY = ['plugins', 'twitch', 'stream-links'] as const;

export function streamLinksKey(target: StreamLinksTarget): readonly unknown[] {
    return [...STREAM_LINKS_KEY, target];
}

export function useStreamLinks(target: StreamLinksTarget | undefined) {
    const { isAuthenticated } = useAuth();
    return useQuery<StreamLinksResponse>({
        queryKey: streamLinksKey(target ?? 'me'),
        queryFn: () => fetchStreamLinks(target ?? 'me'),
        enabled: isAuthenticated && target !== undefined,
        staleTime: 60_000,
    });
}

export function useUpsertStreamLink() {
    const queryClient = useQueryClient();
    return useMutation<StreamLinkDto, Error, { platform: StreamPlatform; handle: string }>({
        mutationFn: ({ platform, handle }) => putStreamLink(platform, handle),
        onSettled: () => queryClient.invalidateQueries({ queryKey: STREAM_LINKS_KEY }),
    });
}

export function useDeleteStreamLink() {
    const queryClient = useQueryClient();
    return useMutation<void, Error, StreamPlatform>({
        mutationFn: (platform) => deleteStreamLink(platform),
        onSettled: () => queryClient.invalidateQueries({ queryKey: STREAM_LINKS_KEY }),
    });
}
