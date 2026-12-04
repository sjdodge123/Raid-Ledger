import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useGameRegistry } from '../../../hooks/use-game-registry';
import { getClassIconUrl } from '../lib/class-icons';
import { isAnyWowGameSlug } from '../lib/wow-era';

interface CharacterClassIconProps {
    characterClass?: string | null | undefined;
    iconClassName?: string | undefined;
    /** ROK-2407: the card's game (`games.id`); the icon renders only when it is a WoW game. */
    gameId?: number | null | undefined;
}

function ClassIconImg({ characterClass, iconClassName }: CharacterClassIconProps) {
    const url = getClassIconUrl(characterClass);
    if (!url) return null;
    return <img src={url} alt="" className={iconClassName ?? 'w-4 h-4 rounded-sm flex-shrink-0'} />;
}

/** Resolves the card's game slug from the cached registry (needs a QueryClientProvider). */
function RegistryClassIcon({ gameId, ...rest }: CharacterClassIconProps & { gameId: number }) {
    const { games } = useGameRegistry();
    const slug = games.find((g) => g.id === gameId)?.slug;
    if (!slug || !isAnyWowGameSlug(slug)) return null;
    return <ClassIconImg {...rest} />;
}

/**
 * ROK-2359 — the WoW class icon on core character / roster cards, through the
 * `character-card:class-icon` slot (core cards no longer import `class-icons`).
 * Context: `characterClass` (the class name), `iconClassName` (the card's
 * size + shape classes) and `gameId` (the card's game). An unknown class
 * renders nothing, so the card's inline row is unchanged.
 *
 * ROK-2407 — class names are shared across games (a BG3 Paladin), so the icon
 * renders only when `gameId` resolves to a WoW game slug. A missing game, or
 * no QueryClient to resolve it with, renders nothing.
 */
export function CharacterClassIcon({ characterClass, iconClassName, gameId }: CharacterClassIconProps) {
    const hasQueryClient = useContext(QueryClientContext) !== undefined;
    if (gameId == null || !hasQueryClient) return null;
    return <RegistryClassIcon gameId={gameId} characterClass={characterClass} iconClassName={iconClassName} />;
}
