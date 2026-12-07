/** ROK-2410 — per-platform copy for the Streaming card and the profile icon row. */
import type { StreamPlatform } from '@raid-ledger/contract';

export const STREAM_PLATFORM_LABELS: Record<StreamPlatform, string> = {
    twitch: 'Twitch',
    youtube: 'YouTube',
    kick: 'Kick',
};

export const STREAM_PLATFORM_PLACEHOLDERS: Record<StreamPlatform, string> = {
    twitch: 'Channel name or link',
    youtube: '@handle or link',
    kick: 'Channel name or link',
};

/**
 * Accessible name of a profile channel icon (Lead ruling, mockup lines 281–298):
 * "<username> on <Platform> (opens in a new tab)", and for the Twitch icon while
 * that member is live "<username> on Twitch, live now (opens in a new tab)".
 */
export function streamLinkLabel(platform: StreamPlatform, username: string, live = false): string {
    const where = live ? `${STREAM_PLATFORM_LABELS[platform]}, live now` : STREAM_PLATFORM_LABELS[platform];
    return `${username} on ${where} (opens in a new tab)`;
}

/** Accessible name of the LIVE badge link (operator ruling 3). */
export function twitchLiveBadgeLabel(username: string): string {
    return `${username} is live on Twitch. Watch (opens in a new tab)`;
}
