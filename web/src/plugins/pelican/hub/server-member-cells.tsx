/**
 * ROK-1831 — the game-server Members columns, read from `GuildMemberRow.server`.
 * Each cell reads on its own (phone card rule in `HubMemberColumn`); online is
 * a dot AND the word, never colour alone. No `groupBy`: one flat list.
 */
import type { JSX } from 'react';
import type { HubMemberRow } from '../../hub-module';
import { lastSeenLabel } from './server-member.helpers';
import { CharacterOwnerName } from '../../../components/hub/character-owner-name';

/** The member's Raid Ledger name — the row's identity (phone card line), so a never-played member is not an anonymous "—". */
export function PlayerCell({ row }: { row: HubMemberRow }): JSX.Element {
    return <span className="font-medium text-foreground" data-testid="server-member-player">{row.name}</span>;
}

export function CharacterCell({ row }: { row: HubMemberRow }): JSX.Element {
    const characterName = row.server?.characterName ?? null;
    if (characterName === null) return <span data-testid="server-member-character">—</span>;
    return <span className="inline-flex min-w-0 max-w-full" data-testid="server-member-character"><CharacterOwnerName name={characterName} ownerDiscordName={row.server?.ownerDiscordName} /></span>;
}

export function OnlineCell({ row }: { row: HubMemberRow }): JSX.Element {
    const online = row.server?.onlineNow === true;
    return (
        <span className="inline-flex items-center gap-1.5" data-testid="server-member-online">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${online ? 'bg-success' : 'bg-faint'}`} />
            {online ? 'Online' : 'Offline'}
        </span>
    );
}

export function LastSeenCell({ row }: { row: HubMemberRow }): JSX.Element {
    return <span data-testid="server-member-last-seen">{lastSeenLabel(row)}</span>;
}
