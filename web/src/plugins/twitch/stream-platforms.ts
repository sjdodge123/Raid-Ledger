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
