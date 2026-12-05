/**
 * ROK-2410 — a member's channel links as a row of 44px icon links in the
 * profile header, under "Member since" (approved mockup, option A). Each opens
 * the server-built `url` in a new tab. Loading, error, signed out or no links
 * → nothing (a non-essential surface).
 *
 * Seam for the live tint (Phase D2): `platformPaint` replaces one platform's
 * default paint classes (e.g. the Twitch icon while live) and
 * `platformLabel` its accessible name; both default to the resting look.
 */
import type { JSX } from 'react';
import { STREAM_PLATFORMS, type StreamLinkDto, type StreamPlatform } from '@raid-ledger/contract';
import { iconButtonHitClass } from '../../components/ui/icon-button-classes';
import { StreamPlatformGlyph } from './stream-platform-glyph';
import { STREAM_PLATFORM_LABELS } from './stream-platforms';
import { useStreamLinks } from './use-stream-links';

const VISUAL = 'inline-flex h-11 w-11 items-center justify-center rounded-lg border transition-colors';
const RESTING_PAINT = 'bg-panel border-edge text-muted group-hover:bg-overlay group-hover:text-foreground';

export interface StreamLinkIconsProps {
    userId: number;
    platformPaint?: Partial<Record<StreamPlatform, string>> | undefined;
    platformLabel?: Partial<Record<StreamPlatform, string>> | undefined;
    className?: string | undefined;
}

function byPlatformOrder(a: StreamLinkDto, b: StreamLinkDto): number {
    return STREAM_PLATFORMS.indexOf(a.platform) - STREAM_PLATFORMS.indexOf(b.platform);
}

export function streamLinkLabel(link: Pick<StreamLinkDto, 'platform' | 'handle'>): string {
    return `${STREAM_PLATFORM_LABELS[link.platform]} channel: ${link.handle}`;
}

export function StreamLinkIcons({ userId, platformPaint, platformLabel, className = 'mt-2.5' }: StreamLinkIconsProps): JSX.Element | null {
    const { data } = useStreamLinks(userId);
    const links = [...(data?.data ?? [])].sort(byPlatformOrder);
    if (links.length === 0) return null;
    return (
        <ul aria-label="Streaming channels" className={`flex flex-wrap items-center gap-2 ${className}`}>
            {links.map((link) => (
                <li key={link.platform}>
                    <a href={link.url} target="_blank" rel="noopener noreferrer"
                        aria-label={platformLabel?.[link.platform] ?? streamLinkLabel(link)}
                        className={iconButtonHitClass({})}>
                        <span className={`${VISUAL} ${platformPaint?.[link.platform] ?? RESTING_PAINT}`}>
                            <StreamPlatformGlyph platform={link.platform} />
                        </span>
                    </a>
                </li>
            ))}
        </ul>
    );
}
