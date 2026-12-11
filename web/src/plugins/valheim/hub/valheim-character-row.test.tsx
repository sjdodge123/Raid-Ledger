/** ROK-2394 — the Characters tab row's claimer chip with and without the claimer's name. */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render-helpers';
import {
    valheimCharacterClaimed,
    valheimCharacterUnclaimed,
} from '../../../test/mocks/valheim-armory-handlers';
import { ValheimCharacterRow } from './valheim-character-row';
import { API_BASE_URL } from '../../../lib/config';

function renderRow(character: typeof valheimCharacterClaimed) {
    return renderWithProviders(
        <ul>
            <ValheimCharacterRow character={character} hubPath="/hubs/4" />
        </ul>,
    );
}

describe('ValheimCharacterRow — claimer chip (ROK-2394)', () => {
    it('names the claimer when the api returns one (members and staff)', () => {
        const owner = valheimCharacterClaimed.claimedBy;
        if (owner === null) throw new Error('fixture must be claimed');
        renderRow(valheimCharacterClaimed);
        expect(screen.getByText(owner.username)).toBeInTheDocument();
        expect(screen.queryByText('Claimed')).not.toBeInTheDocument();
    });

    it('reads Claimed, with no name, when the api withholds the claimer', () => {
        const owner = valheimCharacterClaimed.claimedBy;
        if (owner === null) throw new Error('fixture must be claimed');
        renderRow({ ...valheimCharacterClaimed, claimedBy: null, claimed: true });
        expect(screen.getByText('Claimed')).toBeInTheDocument();
        expect(screen.queryByText(owner.username)).not.toBeInTheDocument();
        expect(screen.queryByText('Unclaimed')).not.toBeInTheDocument();
    });

    it('still reads Unclaimed for a character nobody claimed', () => {
        renderRow(valheimCharacterUnclaimed);
        expect(screen.getByText('Unclaimed')).toBeInTheDocument();
    });
});

describe('owner avatar — signed Discord avatar (ROK-2420)', () => {
    it('draws the owner\'s signed proxy URL', () => {
        const proxy = '/discord-avatars/u/3/3?size=64&sig=abc';
        const owner = valheimCharacterClaimed.claimedBy;
        if (owner === null) throw new Error('fixture must be claimed');
        const character = { ...valheimCharacterClaimed, claimedBy: { ...owner, discordAvatarUrl: proxy, discordLinked: true } };
        const { container } = renderRow(character);
        expect(container.querySelector(`img[src="${API_BASE_URL}${proxy}"]`), `no <img> with the signed proxy src ${API_BASE_URL}${proxy}`).not.toBeNull();
    });
});
