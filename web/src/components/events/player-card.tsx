/**
 * PlayerCard - Shared component for displaying a player across roster slots,
 * unassigned pool, assignment modal, and attendee list (ROK-210 AC-1).
 *
 * Uses resolveAvatar() via AvatarWithFallback for consistent avatar rendering (AC-2).
 * Uses shared role constants from role-colors.ts for consistent badges (AC-3).
 * Supports compact (roster slots) and default (modal/attendees) sizes (AC-1).
 * Truncated names show full text in title tooltip (AC-6).
 */
import type { ViewerRosterAssignment } from '../../lib/api/viewer-event-schemas';
import { Link } from 'react-router-dom';
import { AvatarWithFallback } from '../shared/AvatarWithFallback';
import { toAvatarUser, discordAvatarFields } from '../../lib/avatar';
import { guestProfileLink } from '../../lib/guest-profile-link';
import type { AvatarUser } from '../../lib/avatar';
import { formatRole } from '../../lib/role-colors';
import { PluginSlot } from '../../plugins';
import { RoleIcon } from '../shared/RoleIcon';
import { CharacterPortraitFallback } from '../../plugins/character-portrait';
import { SeriesBadge } from './SeriesBadge';

export interface PlayerCardProps {
    /** Player data from roster assignments — `discordId` is absent for anonymous viewers (ROK-1629) */
    player: ViewerRosterAssignment;
    /** Compact for roster slots, default for modal/attendee list */
    size?: 'compact' | 'default';
    /** Whether to display the role badge */
    showRole?: boolean;
    /** Admin remove handler */
    onRemove?: (() => void) | undefined;
    /** Accent left-border color string (e.g. for matching-role highlight) */
    matchAccent?: string | undefined;
    /** An ANCESTOR owns a stretched action button over this card (RosterSlot): raise the link, Remove and titled badges above it */
    raiseControls?: boolean | undefined;
    /** ROK-2410: show the member's LIVE badge (the `user:live-badge` slot) at the row end — set by RosterCard only */
    showLive?: boolean | undefined;
}

/** Build an AvatarUser that includes character portrait when available */
function buildAvatarUser(player: ViewerRosterAssignment): {
    avatarUser: AvatarUser;
    gameId: string | undefined;
} {
    const base = toAvatarUser({
        id: player.userId,
        avatar: player.avatar,
        discordId: player.discordId ?? null,
        customAvatarUrl: player.customAvatarUrl,
        ...discordAvatarFields(player),
    });
    if (player.character?.avatarUrl) {
        return {
            avatarUser: {
                ...base,
                characters: [
                    ...(base.characters ?? []),
                    { gameId: '__roster__', avatarUrl: player.character.avatarUrl },
                ],
            } satisfies AvatarUser,
            gameId: '__roster__',
        };
    }
    return { avatarUser: base, gameId: undefined };
}

/** Member → /users/<id>; account-less Discord signup (userId 0) → ROK-381 guest profile. */
function playerProfileLink(player: ViewerRosterAssignment) {
    if (player.userId !== 0) return { to: `/users/${player.userId}`, state: undefined };
    return guestProfileLink({ username: player.username, discordId: player.discordId ?? null, avatarHash: player.avatar });
}

/** `relative` lifts a control above an ancestor's stretched action button (RosterSlot, TDB:1949). */
const raise = (raised: boolean) => (raised ? ' relative' : '');
/**
 * A titled badge is raised too, so its tooltip shows on hover. It takes no click, so `cursor-default` stops it
 * inheriting the frame's `cursor-pointer`. Trade-off: a click exactly on a raised badge skips the action.
 */
const raiseBadge = (raised: boolean) => (raised ? ' relative cursor-default' : '');

function PlayerNameLink({ player, raised }: { player: ViewerRosterAssignment; raised: boolean }) {
    const { to, state } = playerProfileLink(player);
    return (
        <Link
            to={to}
            state={state}
            className={`truncate font-medium text-foreground hover:text-indigo-400 transition-colors${raise(raised)}`}
            title={player.username} onClick={(e) => e.stopPropagation()}>
            {player.username}
        </Link>
    );
}

function FlexibilityBadges({ preferredRoles, raised }: { preferredRoles: string[]; raised: boolean }) {
    return (
        <span className={`flex shrink-0 items-center gap-0.5${raiseBadge(raised)}`} title={`Prefers: ${preferredRoles.map(formatRole).join(', ')}`}>
            {preferredRoles.map((r, i) => (
                <span key={`${r}-${i}`} className="inline-flex items-center"><RoleIcon role={r} size="w-5 h-5" /></span>
            ))}
        </span>
    );
}

function PlayerCharacterInfo({ player, raised }: { player: ViewerRosterAssignment; raised: boolean }) {
    if (!player.character) return null;
    return (
        // Raised, the line hugs its text (w-fit) so the card action keeps the rest of the row.
        <p className={`flex items-center gap-1 truncate text-xs text-muted${raised ? ' relative w-fit max-w-full cursor-default' : ''}`}
            title={[player.character.name, player.character.className].filter(Boolean).join(' \u2022 ')}>
            <PluginSlot name="character-card:class-icon" context={{ characterClass: player.character.className, iconClassName: 'w-3.5 h-3.5 rounded-sm flex-shrink-0', gameId: player.character.gameId ?? null }} />
            <span className="truncate">
                {player.character.name}
                {player.character.className && ` \u2022 ${player.character.className}`}
            </span>
        </p>
    );
}

function RemoveButton({ username, onRemove, raised }: { username: string; onRemove: () => void; raised: boolean }) {
    return (
        <button onClick={(e) => { e.stopPropagation(); onRemove(); }}
            className={`shrink-0 flex items-center justify-center w-11 h-11 rounded text-dim hover:bg-danger/10 hover:text-danger transition-colors${raise(raised)}`}
            aria-label={`Remove ${username} from slot`} title="Remove from slot">
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
        </button>
    );
}

function PlayerCardBody({ player, raised }: { player: ViewerRosterAssignment; raised: boolean }) {
    const isTentative = player.signupStatus === 'tentative';
    const isRunningLate = player.runningLate === true;
    const lateTitle = player.lateMinutes ? `Running late (+${player.lateMinutes} min)` : 'Running late';
    const preferredRoleBadges = player.preferredRoles && player.preferredRoles.length > 0 ? player.preferredRoles : null;
    return (
        <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
                <PlayerNameLink player={player} raised={raised} />
                {isTentative && (
                    <span className={`shrink-0 rounded-full bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning${raiseBadge(raised)}`} title="Tentative — may not attend">&#x23F3;</span>
                )}
                {isRunningLate && (
                    <span className={`shrink-0 rounded-full bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning${raiseBadge(raised)}`} title={lateTitle}>&#9200;{player.lateMinutes ? ` +${player.lateMinutes}m` : ''}</span>
                )}
                {player.inSeries === true && <SeriesBadge showLabel title="Signed up for the series" className={`shrink-0${raiseBadge(raised)}`} />}
                {preferredRoleBadges && <FlexibilityBadges preferredRoles={preferredRoleBadges} raised={raised} />}
            </div>
            <PlayerCharacterInfo player={player} raised={raised} />
        </div>
    );
}

/** The player's avatar; a plugin may swap in its own portrait for a character with no render (ROK-1761). */
function PlayerAvatar({ player, avatarUser, gameId, isCompact }: { player: ViewerRosterAssignment; avatarUser: AvatarUser; gameId: string | undefined; isCompact: boolean }) {
    const avatar = <AvatarWithFallback user={avatarUser} gameId={gameId} username={player.username} sizeClassName={isCompact ? 'h-8 w-8' : 'h-10 w-10'} />;
    const c = player.character;
    if (!c) return avatar;
    return (
        <CharacterPortraitFallback size={isCompact ? 'sm' : 'md'}
            character={{ name: c.name, avatarUrl: c.avatarUrl, race: c.race, class: c.className, gameVariant: c.gameVariant, ruleset: c.ruleset, gameId: c.gameId }}>
            {avatar}
        </CharacterPortraitFallback>
    );
}

export function PlayerCard({ player, size = 'default', onRemove, matchAccent, raiseControls = false, showLive = false }: PlayerCardProps) {
    const { avatarUser, gameId } = buildAvatarUser(player);
    const isCompact = size === 'compact';
    const borderStyle = matchAccent ? { borderLeft: `3px solid ${matchAccent}` } : undefined;

    return (
        <div className={`flex items-center gap-3 rounded-lg border border-edge bg-panel/50
                ${isCompact ? 'p-2' : 'p-2.5'}
                transition-all`}
            style={borderStyle}>
            <PlayerAvatar player={player} avatarUser={avatarUser} gameId={gameId} isCompact={isCompact} />
            <PlayerCardBody player={player} raised={raiseControls} />
            {/* The badge link is `relative` (its 44px hit overlay), so it is raised above RosterSlot's stretched button too. Guests (userId 0) have no stream. */}
            {showLive && player.userId > 0 && (
                <PluginSlot name="user:live-badge" context={{ userId: player.userId, username: player.username, placement: 'roster' }} />
            )}
            {onRemove && <RemoveButton username={player.username} onRemove={onRemove} raised={raiseControls} />}
        </div>
    );
}
