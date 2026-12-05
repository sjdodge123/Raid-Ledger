/** ROK-2410 — per-platform copy for the Streaming card and the profile icon row. */
import type { StreamLinkDto, StreamPlatform } from '@raid-ledger/contract';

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

/** Accessible name of a profile channel icon: "<Platform> channel: <handle>". */
export function streamLinkLabel(link: Pick<StreamLinkDto, 'platform' | 'handle'>): string {
    return `${STREAM_PLATFORM_LABELS[link.platform]} channel: ${link.handle}`;
}
