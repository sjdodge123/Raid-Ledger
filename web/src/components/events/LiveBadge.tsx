/**
 * LiveBadge — Pulsing magenta dot + "LIVE" text badge (ROK-293).
 * Used to indicate an ad-hoc event is currently active.
 *
 * ROK-2410 — with `href` it is an external link to a live stream: an `<a>`
 * opening a new tab (`rel="noopener noreferrer"`), a ↗ glyph after "LIVE",
 * a transparent 44×44 hit overlay (`HIT_OVERLAY_44`, which also makes it
 * `relative`, so it paints above a card's stretched link) and `label` as its
 * accessible name. Without `href` it renders exactly as before.
 */
import type { JSX } from 'react';
import { FOCUS_RING } from '../ui/form-classes';
import { HIT_OVERLAY_44 } from '../ui/icon-button-classes';

const PILL = 'inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-semibold rounded-full bg-fuchsia-500/20 text-fuchsia-400 border border-fuchsia-500/30';

export interface LiveBadgeProps {
    className?: string | undefined;
    /** External stream URL — turns the badge into a new-tab link. */
    href?: string | undefined;
    /** Accessible name of the link form, e.g. "Bramble is live on Twitch. Watch (opens in a new tab)". */
    label?: string | undefined;
}

function LiveDot(): JSX.Element {
    return (
        <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-fuchsia-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-fuchsia-500" />
        </span>
    );
}

/** ↗ — "leaves the site", in the pill's own text colour. */
function ExternalGlyph(): JSX.Element {
    return (
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M13.5 5.5h5v5M18.5 5.5l-8 8M16.5 13.5v5h-11v-11h5" />
        </svg>
    );
}

export function LiveBadge({ className = '', href, label }: LiveBadgeProps): JSX.Element {
    if (href !== undefined) {
        return (
            <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label ?? 'Live now. Watch (opens in a new tab)'}
                className={`${PILL} ${HIT_OVERLAY_44} shrink-0 whitespace-nowrap transition-opacity hover:opacity-80 ${FOCUS_RING} ${className}`}>
                <LiveDot />
                LIVE
                <ExternalGlyph />
            </a>
        );
    }
    return (
        <span className={`${PILL} ${className}`} aria-label="Live event">
            <LiveDot />
            LIVE
        </span>
    );
}
