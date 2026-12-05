/**
 * LiveBadge for /dev/design-system (docs/design-system.md §4.3, ROK-2410).
 *
 * The static "Live event" pill and its external-link form: `href` makes it a
 * new-tab `<a>` with a ↗ glyph, a transparent 44×44 hit overlay and `label` as
 * its accessible name. Shown on its own and raised inside a Players-style card
 * whose name link is stretched over the card — two sibling links, never one
 * nested in the other. Colours are LiveBadge's own (repainted for the light
 * family in index.css); the card is tokens only.
 */
import type { JSX } from 'react';
import { LiveBadge } from '../../components/events/LiveBadge';
import { PLAYER_CARD_LINK } from '../../components/players/player-card-link';
import { StateFrame } from './design-system-bits';

const LABEL = 'Bramble is live on Twitch. Watch (opens in a new tab)';

export function LiveBadgeDemo(): JSX.Element {
    return (
        <StateFrame label="LiveBadge — static and external link"
            note="Without href: a status span. With href: the stream link (new tab, ↗, 44px hit area). In a card the badge sits beside the stretched name link.">
            <div className="w-full space-y-3" data-testid="ds-live-badge">
                <div className="flex flex-wrap items-center gap-3">
                    <LiveBadge />
                    <LiveBadge href="https://www.twitch.tv/" label={LABEL} />
                </div>
                <div className="relative flex w-40 flex-col items-center gap-2 rounded-lg border border-edge bg-panel p-4 text-center transition-colors hover:bg-overlay group">
                    <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-full bg-overlay text-2xl text-muted">B</span>
                    <a href="#overlays" onClick={(e) => e.preventDefault()}
                        className={`mt-1 block max-w-full truncate text-sm font-medium text-foreground ${PLAYER_CARD_LINK}`}>Bramble</a>
                    <LiveBadge href="https://www.twitch.tv/" label={LABEL} />
                </div>
            </div>
        </StateFrame>
    );
}
