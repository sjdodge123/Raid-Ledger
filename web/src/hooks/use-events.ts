import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getEvents, getEvent, getEventRoster, getEventDetail, getEventVariantContext, cancelEvent, deleteEvent, updateSeries, deleteSeries, cancelSeries } from '../lib/api-client';
import type { EventListParams } from '../lib/api-client';
import { useInfiniteList } from './use-infinite-list';
import { invalidateOpenPolls } from '../components/hub/events/hub-polls-api';
import { plannedVoiceRefetchDelay } from './planned-voice-refetch';
import type { EventResponseDto, SeriesScope, UpdateEventDto } from '@raid-ledger/contract';

/**
 * Hook to fetch paginated event list.
 * Pass `undefined` to disable the query (e.g. when a dependency isn't ready yet).
 */
export function useEvents(params?: EventListParams) {
    const resolvedParams = params ?? { upcoming: true };
    return useQuery({
        queryKey: ['events', resolvedParams],
        queryFn: () => getEvents(resolvedParams),
        enabled: params !== undefined,
    });
}

/**
 * Infinite-scroll variant of useEvents (ROK-361).
 * Loads pages automatically as the user scrolls down.
 */
export function useInfiniteEvents(params?: EventListParams) {
    const resolvedParams = params ?? { upcoming: true };
    return useInfiniteList<EventResponseDto>({
        queryKey: ['events', 'infinite', resolvedParams],
        queryFn: (page) => getEvents({ ...resolvedParams, page }),
        enabled: params !== undefined,
    });
}

/**
 * Hook to fetch a single event by ID
 */
export function useEvent(eventId: number) {
    return useQuery({
        queryKey: ['events', eventId],
        queryFn: () => getEvent(eventId),
        enabled: !!eventId,
    });
}

/**
 * Hook to fetch event roster
 */
export function useEventRoster(eventId: number) {
    return useQuery({
        queryKey: ['events', eventId, 'roster'],
        queryFn: () => getEventRoster(eventId),
        enabled: !!eventId,
    });
}

/**
 * Hook to fetch the composite event-detail bundle (ROK-1046).
 * Returns `{ event, roster, rosterAssignments, pugs, voiceChannel }` in one call.
 * While the voice channel is a planned temporary one, it refetches shortly after
 * the channel opens (bounded retries) so an open page swaps to the live link.
 */
export function useEventDetail(eventId: number) {
    return useQuery({
        queryKey: ['events', eventId, 'detail'],
        queryFn: () => getEventDetail(eventId),
        enabled: !!eventId,
        refetchInterval: (query) => plannedVoiceRefetchDelay(query.state.data?.voiceChannel, Date.now()),
        // Bounded (~11 requests per planned channel), so a backgrounded tab still flips to the live link.
        refetchIntervalInBackground: true,
    });
}

/**
 * ROK-587: Hook to fetch dominant game variant/region context from an event's signups.
 * Used to auto-populate the variant selector when importing a character.
 * @param eventId - Event ID to fetch context for
 * @param enabled - Whether to enable the query (e.g., only for WoW Classic events)
 */
export function useEventVariantContext(eventId: number | undefined, enabled = true) {
    return useQuery({
        queryKey: ['events', eventId, 'variant-context'],
        queryFn: () => getEventVariantContext(eventId!),
        enabled: !!eventId && enabled,
        staleTime: 60_000, // Cache for 1 minute
    });
}

/**
 * Hook to cancel an event (ROK-374)
 */
export function useCancelEvent(eventId: number) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (reason?: string) => cancelEvent(eventId, reason),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['events', eventId] });
            queryClient.invalidateQueries({ queryKey: ['events', eventId, 'detail'], exact: true });
            queryClient.invalidateQueries({ queryKey: ['events'] });
            invalidateOpenPolls(queryClient);
        },
    });
}

/** Hook to delete an event (ROK-429). */
export function useDeleteEvent(eventId: number) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => deleteEvent(eventId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['events', eventId, 'detail'], exact: true });
            queryClient.invalidateQueries({ queryKey: ['events'] });
            invalidateOpenPolls(queryClient);
        },
    });
}

/** Hook to update a series of events (ROK-429). */
export function useUpdateSeries(eventId: number) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (args: { scope: SeriesScope; data: UpdateEventDto }) =>
            updateSeries(eventId, args.scope, args.data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['events', eventId, 'detail'], exact: true });
            queryClient.invalidateQueries({ queryKey: ['events'] });
        },
    });
}

/** Hook to delete a series of events (ROK-429). */
export function useDeleteSeries(eventId: number) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (scope: SeriesScope) => deleteSeries(eventId, scope),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['events', eventId, 'detail'], exact: true });
            queryClient.invalidateQueries({ queryKey: ['events'] });
            invalidateOpenPolls(queryClient);
        },
    });
}

/** Hook to cancel a series of events (ROK-429). */
export function useCancelSeries(eventId: number) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (args: { scope: SeriesScope; reason?: string }) =>
            cancelSeries(eventId, args.scope, args.reason),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['events', eventId, 'detail'], exact: true });
            queryClient.invalidateQueries({ queryKey: ['events'] });
            invalidateOpenPolls(queryClient);
        },
    });
}
