/** ROK-2394 — the Characters tab row's claimer chip with and without the claimer's name. */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render-helpers';
import {
    valheimCharacterClaimed,
    valheimCharacterUnclaimed,
} from '../../../test/mocks/valheim-armory-handlers';
import { ValheimCharacterRow } from './valheim-character-row';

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
