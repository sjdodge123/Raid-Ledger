/**
 * ROK-2387 — a hub character name followed by its owner's Discord name, so a
 * member can tell who plays `Thrall`: `Thrall (roknua)`. The name keeps
 * priority at 375 px: the muted parenthetical truncates first. No owner label
 * (visitor, unclaimed character, unlinked user) renders the name alone, never
 * an empty `()`. Screen readers hear "Thrall, Discord roknua".
 *
 * `name` is usually a `CharacterLink` or the widget's own plain-text name; the
 * owner part sits outside it so a link never swallows the Discord name.
 */
import type { ComponentProps, JSX, ReactNode } from 'react';
import { CharacterLink } from './character-link';
import { ownerLabel, useOwnerFor } from './character-owner-name.helpers';

interface CharacterOwnerNameProps {
    /** The character name node (a `CharacterLink`, a `Link` or plain text). */
    name: ReactNode;
    /** The owner's Discord display name; absent / null / blank renders the name alone. */
    ownerDiscordName?: string | null | undefined;
    /** Extra classes on the wrapper (e.g. `w-full` inside a table cell). */
    className?: string;
}

export function CharacterOwnerName({ name, ownerDiscordName, className = '' }: CharacterOwnerNameProps): JSX.Element {
    const owner = ownerLabel(ownerDiscordName);
    if (owner === null) return <>{name}</>;
    return (
        <span className={`inline-flex min-w-0 max-w-full items-baseline gap-1 ${className}`} data-testid="character-owner-name">
            <span className="min-w-0 max-w-full shrink-0 truncate">{name}</span>
            <span className="min-w-0 truncate text-xs font-normal text-muted" title={`Discord: ${owner}`} data-testid="character-owner-discord">
                <span className="sr-only">, Discord {owner}</span>
                <span aria-hidden="true">({owner})</span>
            </span>
        </span>
    );
}

/**
 * A `CharacterLink` followed by its owner's Discord name, looked up in the
 * nearest `OwnerNamesContext` by `characterId` (a null id or no published map
 * renders the link alone). For rows whose widget publishes the response's map.
 */
export function OwnedCharacterLink(props: ComponentProps<typeof CharacterLink>): JSX.Element {
    const ownerOf = useOwnerFor();
    return <CharacterOwnerName name={<CharacterLink {...props} />} ownerDiscordName={ownerOf(props.characterId)} />;
}
