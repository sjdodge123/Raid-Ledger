/** ROK-2387 — the Pelican Members "Character" cell shows the owner's Discord name after the character. */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { HubMemberRow } from '../../hub-module';
import { CharacterCell } from './server-member-cells';
import { buildCommunityMember } from '../../../test/factories/community-hub';

type ServerFacts = NonNullable<HubMemberRow['server']>;

function rowWith(server: Partial<ServerFacts> | null): HubMemberRow {
    const facts: ServerFacts = { characterName: null, onlineNow: false, lastSeenAt: null, source: 'presence', ...server };
    return { ...buildCommunityMember(1, 'Rok', 'member'), ...(server === null ? {} : { server: facts }) };
}

describe('Pelican CharacterCell — owner Discord name (ROK-2387)', () => {
    it('renders the character then the muted Discord owner', () => {
        render(<CharacterCell row={rowWith({ characterName: 'Thrall', ownerDiscordName: 'roknua' })} />);
        expect(screen.getByTestId('server-member-character')).toHaveTextContent('Thrall, Discord (roknua)');
        expect(screen.getByTestId('character-owner-discord')).toHaveTextContent('(roknua)');
    });

    it('renders the character alone when the owner is absent (visitor view)', () => {
        render(<CharacterCell row={rowWith({ characterName: 'Thrall' })} />);
        expect(screen.getByTestId('server-member-character')).toHaveTextContent(/^Thrall$/);
        expect(screen.queryByTestId('character-owner-discord')).toBeNull();
    });

    it('renders a dash for a member who never played', () => {
        render(<CharacterCell row={rowWith(null)} />);
        expect(screen.getByTestId('server-member-character')).toHaveTextContent('—');
    });
});
