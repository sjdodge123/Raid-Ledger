import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '../lib/toast';
import {
    fetchNotifications,
    fetchUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    fetchPreferences,
    patchPreferences,
    fetchChannelAvailability,
} from './notifications-api';
import { viewerCacheGeneration } from './viewer-private-caches';

export interface Notification {
    id: string;
    userId: number;
    type: string;
    title: string;
    message: string;
    payload?: Record<string, unknown>;
    readAt?: string;
    createdAt: string;
    expiresAt?: string;
}

export type NotificationType =
    | 'slot_vacated'
    | 'event_reminder'
    | 'event_roster_ping' /** ROK-2390 */
    | 'new_event'
    | 'subscribed_game'
    | 'achievement_unlocked'
    | 'level_up'
    | 'missed_event_nudge'
    | 'event_rescheduled'
    | 'event_delayed'
    | 'running_late'
    | 'bench_promoted'
    | 'event_cancelled'
    | 'roster_reassigned'
    | 'tentative_displaced'
    | 'member_returned'
    | 'recruitment_reminder'
    | 'role_gap_alert'
    | 'lineup_steam_nudge'
    | 'community_lineup'
    /** ROK-2311 — split out of `community_lineup`: scheduling-poll notices (lineup-linked + standalone). */
    | 'scheduling_poll'
    /** ROK-2311 — split out of `community_lineup`: LFG offers after a lineup (in-app only). */
    | 'lineup_lfg_offer'
    /** ROK-2311 — split out of `slot_vacated`: you lost access to an event's private voice channel. */
    | 'voice_access_lost'
    | 'post_event_followup'
    | 'lfg_invite'
    | 'lfg_player_invite'
    | 'hub_leader_post'
    | 'hub_event_tagged'
    | 'hub_proposal_submitted'
    | 'hub_proposal_reviewed'
    | 'valheim_claim_suggestion'
    /** ROK-2187 — your GG <year> is ready (the in-app path for players without Discord, Q6). */
    | 'gg_ready'
    /** ROK-1866 — a connected calendar stopped syncing and needs reconnecting. */
    | 'calendar_needs_reconnect'
    | 'system';

export type Channel = 'inApp' | 'push' | 'discord';
export type ChannelPrefs = Record<
    NotificationType,
    Record<Channel, boolean>
>;

export interface NotificationPreferences {
    userId: number;
    channelPrefs: ChannelPrefs;
}

export interface UpdatePreferencesInput {
    channelPrefs: Partial<
        Record<NotificationType, Partial<Record<Channel, boolean>>>
    >;
}

export interface ChannelAvailability {
    discord: { available: boolean; reason?: string };
}

const NOTIFICATION_STALE_TIME = 30 * 1000;
const PREFERENCES_STALE_TIME = 5 * 60 * 1000;

/**
 * Unread badge count only (ROK-2384): the bell mounts this, so the list query
 * runs only once the dropdown opens. Same key as before, so every
 * `['notifications']` invalidation still refreshes the badge.
 */
export function useUnreadNotificationCount(): number {
    const { data: unreadCount = 0 } = useQuery({
        queryKey: ['notifications', 'unread-count'],
        queryFn: fetchUnreadCount,
        staleTime: NOTIFICATION_STALE_TIME,
    });
    return unreadCount;
}

/**
 * Mark one notification read without mounting the list query (ROK-2384): for
 * deep links and invite buttons that only need `markRead`. Invalidates every
 * `['notifications']` query, so the badge and any open list refresh.
 */
export function useMarkNotificationRead(): (id: string) => void {
    const queryClient = useQueryClient();
    const { mutate } = useMutation({
        mutationFn: markNotificationRead,
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    });
    return mutate;
}

/** Hook for managing notifications */
export function useNotifications(limit = 20, offset = 0) {
    const queryClient = useQueryClient();

    const { data: notifications = [], isLoading, error } = useQuery({
        queryKey: ['notifications', limit, offset],
        queryFn: () => fetchNotifications(limit, offset),
        staleTime: NOTIFICATION_STALE_TIME,
    });

    const unreadCount = useUnreadNotificationCount();

    const invalidate = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });
    const markRead = useMarkNotificationRead();
    const markAllReadMutation = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: invalidate });

    return { notifications, unreadCount, isLoading, error, markRead, markAllRead: markAllReadMutation.mutate };
}

function buildOptimisticPrefs(
    previous: NotificationPreferences,
    input: UpdatePreferencesInput,
): NotificationPreferences {
    const optimistic: NotificationPreferences = {
        ...previous,
        channelPrefs: { ...previous.channelPrefs },
    };
    for (const [type, channels] of Object.entries(input.channelPrefs)) {
        const t = type as NotificationType;
        if (optimistic.channelPrefs[t] && channels) {
            optimistic.channelPrefs[t] = { ...optimistic.channelPrefs[t], ...channels };
        }
    }
    return optimistic;
}

/** True once the viewer caches were dropped (logout, identity change) after `context` was captured. */
function isDroppedSince(context: { generation: number }): boolean {
    return context.generation !== viewerCacheGeneration();
}

function usePreferencesMutation(queryClient: ReturnType<typeof useQueryClient>, queryKey: string[]) {
    return useMutation({
        mutationFn: patchPreferences,
        onMutate: async (input: UpdatePreferencesInput) => {
            await queryClient.cancelQueries({ queryKey });
            const previous = queryClient.getQueryData<NotificationPreferences>(queryKey);
            if (previous) queryClient.setQueryData(queryKey, buildOptimisticPrefs(previous, input));
            return { previous, generation: viewerCacheGeneration() };
        },
        onSuccess: () => toast.success('Preferences updated', { id: 'notif-prefs' }),
        onError: (_err, _vars, context) => {
            if (context?.previous && !isDroppedSince(context)) queryClient.setQueryData(queryKey, context.previous);
            toast.error('Failed to update preferences', { id: 'notif-prefs' });
        },
        onSettled: async (_data, _err, _vars, context) => {
            if (!context || !isDroppedSince(context)) await queryClient.invalidateQueries({ queryKey });
        },
    });
}

/** Hook for managing notification preferences with optimistic updates */
export function useNotificationPreferences() {
    const queryClient = useQueryClient();
    const queryKey = ['notifications', 'preferences'];

    const { data: preferences, isLoading, error } = useQuery({ queryKey, queryFn: fetchPreferences, staleTime: PREFERENCES_STALE_TIME });
    const { data: channelAvailability } = useQuery({ queryKey: ['notifications', 'channels'], queryFn: fetchChannelAvailability, staleTime: PREFERENCES_STALE_TIME });
    const updateMutation = usePreferencesMutation(queryClient, queryKey);

    return { preferences, isLoading, error, updatePreferences: updateMutation.mutate, channelAvailability };
}
