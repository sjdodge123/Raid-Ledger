import type { UserPreviewDto } from '@raid-ledger/contract';
import { Link } from 'react-router-dom';
import { resolveAvatar, toAvatarUser } from '../../lib/avatar';
import { PluginSlot } from '../../plugins';
import { PLAYER_CARD_LINK } from './player-card-link';

interface MobilePlayerCardProps {
    player: UserPreviewDto;
}

/**
 * Mobile-optimized player card — vertical layout with 64px avatar.
 * Renders below md breakpoint in a 2-column grid.
 */
function PlayerAvatar({ url, username }: { url?: string | null; username: string }) {
    return (
        <>
            {url ? (
                <img src={url} alt={username} className="w-16 h-16 rounded-full bg-overlay object-cover"
                    onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextElementSibling?.classList.remove('hidden'); }} />
            ) : null}
            <div className={`w-16 h-16 rounded-full bg-overlay flex items-center justify-center text-2xl text-secondary ${url ? 'hidden' : ''}`}>
                {username.charAt(0).toUpperCase()}
            </div>
        </>
    );
}

export function MobilePlayerCard({ player }: MobilePlayerCardProps) {
    const avatar = resolveAvatar(toAvatarUser(player));

    return (
        // ROK-2410: the name link is stretched over the card (PLAYER_CARD_LINK) so the LIVE badge link sits beside it, never inside it.
        <div data-testid="mobile-player-card"
            className="relative flex flex-col items-center gap-2 p-4 bg-surface rounded-lg border border-edge hover:bg-overlay hover:border-dim transition-colors text-center group">
            <PlayerAvatar url={avatar.url} username={player.username} />
            <div className="min-w-0 w-full">
                <h3 className="font-medium text-sm text-foreground group-hover:text-emerald-400 transition-colors truncate">
                    <Link to={`/users/${player.id}`} className={PLAYER_CARD_LINK}>{player.username}</Link>
                </h3>
            </div>
            <PluginSlot name="user:live-badge" context={{ userId: player.id, username: player.username, placement: 'player-card' }} />
        </div>
    );
}
