/**
 * ROK-2410 — the profile header's channel icons. While the member is live on
 * Twitch (and the twitch plugin is on) the Twitch icon takes the LIVE badge's
 * tint and its name says "live now" — through StreamLinkIcons' paint/label
 * seam. The tint reuses LiveBadge's own classes, which index.css repaints for
 * the light family (no new colour). The links themselves stay on with the
 * plugin off (spec OQ1); only the tint is plugin-gated.
 */
import type { JSX } from 'react';
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { usePluginStore } from '../../stores/plugin-store';
import { StreamLinkIcons } from './stream-link-icons';
import { streamLinkLabel } from './stream-platforms';
import { useTwitchLive } from './use-twitch-live';

const TWITCH_LIVE_ICON_PAINT = 'bg-fuchsia-500/20 border-fuchsia-500/30 text-fuchsia-400 group-hover:opacity-80';

export function ProfileStreamLinkIcons({ userId, username }: { userId: number; username: string }): JSX.Element | null {
    const pluginOn = usePluginStore((s) => s.activeSlugs.has(TWITCH_PLUGIN_ID));
    const live = useTwitchLive(pluginOn).has(userId);
    return (
        <StreamLinkIcons userId={userId} username={username}
            platformPaint={live ? { twitch: TWITCH_LIVE_ICON_PAINT } : undefined}
            platformLabel={live ? { twitch: streamLinkLabel('twitch', username, true) } : undefined} />
    );
}
