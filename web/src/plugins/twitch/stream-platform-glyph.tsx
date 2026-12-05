/**
 * ROK-2410 — platform glyphs from the approved mockup: generic outline marks
 * in the heroicons 24/outline style (1.5 stroke), not brand logo files. They
 * paint with `currentColor`, so the caller's text token sets the colour.
 */
import type { JSX } from 'react';
import type { StreamPlatform } from '@raid-ledger/contract';

const STROKE = {
    fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round',
} as const;

function GlyphPaths({ platform }: { platform: StreamPlatform }): JSX.Element {
    if (platform === 'twitch') {
        return (<><path d="M4.5 3.5h15v10.5l-4.5 4.5h-4l-3 3v-3h-3.5z" /><path d="M11 8v4.5M15.5 8v4.5" /></>);
    }
    if (platform === 'youtube') {
        return (<><rect x="2.5" y="5.5" width="19" height="13" rx="4" /><path d="M10 9.25v5.5l4.75-2.75z" fill="currentColor" /></>);
    }
    return (<><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M9.5 7.5v9M15 7.5l-5 4.5 5 4.5" /></>);
}

/** Decorative (aria-hidden): the control around it carries the name. */
export function StreamPlatformGlyph({ platform, className = 'h-5 w-5' }: {
    platform: StreamPlatform; className?: string;
}): JSX.Element {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className} data-platform={platform} {...STROKE}>
            <GlyphPaths platform={platform} />
        </svg>
    );
}
