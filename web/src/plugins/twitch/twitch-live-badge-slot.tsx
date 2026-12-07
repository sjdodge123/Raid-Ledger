/**
 * ROK-2410 — the `user:live-badge` slot: a LIVE badge linking to the member's
 * Twitch stream (new tab). PluginSlot renders it only while the twitch plugin
 * is active; it then renders nothing unless the viewer is signed in, live
 * tracking is enabled and the member is in the live set. Loading, error and
 * not-live all render nothing — never a spinner on every card.
 */
import type { JSX } from 'react';
import { LiveBadge } from '../../components/events/LiveBadge';
import { twitchLiveBadgeLabel } from './stream-platforms';
import { useTwitchLive } from './use-twitch-live';

export type LiveBadgePlacement = 'profile' | 'player-card' | 'roster';

export interface TwitchLiveBadgeSlotProps {
    userId: number;
    username: string;
    /** Where the host renders it. The pill looks the same everywhere (approved mockup); the host lays it out. */
    placement: LiveBadgePlacement;
}

export function TwitchLiveBadgeSlot({ userId, username }: TwitchLiveBadgeSlotProps): JSX.Element | null {
    const url = useTwitchLive().get(userId);
    if (url === undefined) return null;
    return <LiveBadge href={url} label={twitchLiveBadgeLabel(username)} />;
}
