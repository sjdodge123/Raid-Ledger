/**
 * ROK-2387 — string helpers behind `CharacterOwnerName`: blank-label
 * normalising, the plain-text `Thrall (roknua)` form for string-only surfaces
 * (titles, map tooltips), and the per-character map lookup every hub widget
 * uses (`ownerDiscordNames` keyed by character id; Valheim keys are numbers
 * stringified, unclaimed rows have no id and so no label).
 */
import { createContext, useContext } from 'react';

/** Normalises an owner label: blank or whitespace-only is treated as absent. */
export function ownerLabel(ownerDiscordName: string | null | undefined): string | null {
    const trimmed = ownerDiscordName?.trim() ?? '';
    return trimmed === '' ? null : trimmed;
}

/** Plain-text form for string-only surfaces (titles, map tooltips, aria labels). */
export function characterOwnerText(name: string, ownerDiscordName: string | null | undefined): string {
    const owner = ownerLabel(ownerDiscordName);
    return owner === null ? name : `${name} (${owner})`;
}

/** Looks a character's owner label up in a response's `ownerDiscordNames` map; a missing id or map yields none. */
export function ownerFor(
    names: Readonly<Record<string, string>> | undefined,
    characterId: string | number | null | undefined,
): string | undefined {
    if (names === undefined || characterId === null || characterId === undefined) return undefined;
    return names[String(characterId)];
}

/**
 * A widget publishes its response's `ownerDiscordNames` map once, so deep rows
 * read their own label without threading the map through every layer.
 */
export const OwnerNamesContext = createContext<Readonly<Record<string, string>> | undefined>(undefined);

/** The owner lookup for the nearest `OwnerNamesContext` (none published → every lookup is empty). */
export function useOwnerFor(): (characterId: string | number | null | undefined) => string | undefined {
    const names = useContext(OwnerNamesContext);
    return (characterId) => ownerFor(names, characterId);
}
