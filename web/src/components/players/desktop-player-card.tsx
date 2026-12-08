import type { JSX } from 'react';
import type { UserPreviewDto } from '@raid-ledger/contract';
import { Link } from 'react-router-dom';
import { resolveAvatar, toAvatarUser } from '../../lib/avatar';
import { PluginSlot } from '../../plugins';
import { PLAYER_CARD_LINK } from './player-card-link';

/** Players grid card from md up (the phone grid uses MobilePlayerCard). ROK-2410: the name link is stretched over the card (PLAYER_CARD_LINK) so the LIVE badge link sits beside it, never inside it. */
export function DesktopPlayerCard({ player }: { player: UserPreviewDto }): JSX.Element {
    const avatar = resolveAvatar(toAvatarUser(player));
    return (
        <div data-testid="desktop-player-card" className="relative flex flex-col items-center gap-2 bg-panel border border-edge rounded-lg p-4 hover:bg-overlay transition-colors text-center group">
            {avatar.url ? <img src={avatar.url} alt={player.username} className="w-16 h-16 rounded-full mx-auto bg-overlay object-cover"
                onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextElementSibling?.classList.remove('hidden'); }} /> : null}
            <div className={`w-16 h-16 rounded-full mx-auto bg-overlay flex items-center justify-center text-2xl text-secondary ${avatar.url ? 'hidden' : ''}`}>{player.username.charAt(0).toUpperCase()}</div>
            <Link to={`/users/${player.id}`} className={`mt-1 block max-w-full text-sm font-medium text-foreground group-hover:text-emerald-400 transition-colors truncate ${PLAYER_CARD_LINK}`}>{player.username}</Link>
            <PluginSlot name="user:live-badge" context={{ userId: player.id, username: player.username, placement: 'player-card' }} />
        </div>
    );
}
