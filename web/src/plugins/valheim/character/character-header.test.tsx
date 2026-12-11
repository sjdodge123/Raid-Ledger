/** ROK-1931 Q2 = A — the header's "Deaths (all worlds)" line from the detail read's `deathCount`. */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { valheimCharacterClaimed } from '../../../test/mocks/valheim-armory-handlers';
import { ValheimCharacterHeader } from './character-header';
import { API_BASE_URL } from '../../../lib/config';

describe('ValheimCharacterHeader — lifetime deaths (ROK-1931)', () => {
    it('shows "Deaths (all worlds): N" in text-muted when deathCount is a number', () => {
        render(<ValheimCharacterHeader character={{ ...valheimCharacterClaimed, deathCount: 57 }} />);
        const line = screen.getByText('Deaths (all worlds): 57');
        expect(line.className).toContain('text-muted');
    });

    it('shows zero deaths — 0 is a reported stat, not a missing one', () => {
        render(<ValheimCharacterHeader character={{ ...valheimCharacterClaimed, deathCount: 0 }} />);
        expect(screen.getByText('Deaths (all worlds): 0')).toBeInTheDocument();
    });

    it('hides the line when deathCount is null or absent', () => {
        const { unmount } = render(
            <ValheimCharacterHeader character={{ ...valheimCharacterClaimed, deathCount: null }} />,
        );
        expect(screen.queryByText(/Deaths \(all worlds\)/)).not.toBeInTheDocument();
        unmount();
        render(<ValheimCharacterHeader character={valheimCharacterClaimed} />);
        expect(screen.queryByText(/Deaths \(all worlds\)/)).not.toBeInTheDocument();
    });
});

describe('ValheimCharacterHeader — claimer withheld from a non-member (ROK-2394)', () => {
    const hidden = { ...valheimCharacterClaimed, claimedBy: null, claimed: true };

    it('reads "Owned by a hub member" + the Claimed chip, never "No owner yet" or a name', () => {
        render(<ValheimCharacterHeader character={hidden} />);
        expect(screen.getByText('Owned by a hub member')).toBeInTheDocument();
        expect(screen.getByText('Claimed')).toBeInTheDocument();
        expect(screen.queryByText('No owner yet')).not.toBeInTheDocument();
        expect(screen.queryByText('member1')).not.toBeInTheDocument();
    });

    it('still names the owner when the API sends one', () => {
        render(<ValheimCharacterHeader character={valheimCharacterClaimed} />);
        expect(screen.getByText('member1')).toBeInTheDocument();
        expect(screen.queryByText('Owned by a hub member')).not.toBeInTheDocument();
    });
});

describe('owner avatar — signed Discord avatar (ROK-2420)', () => {
    it('draws the owner\'s signed proxy URL', () => {
        const proxy = '/discord-avatars/u/3/3?size=64&sig=abc';
        const owner = valheimCharacterClaimed.claimedBy;
        if (owner === null) throw new Error('fixture must be claimed');
        const character = { ...valheimCharacterClaimed, claimedBy: { ...owner, discordAvatarUrl: proxy, discordLinked: true } };
        const { container } = render(<ValheimCharacterHeader character={character} />);
        expect(container.querySelector(`img[src="${API_BASE_URL}${proxy}"]`), `no <img> with the signed proxy src ${API_BASE_URL}${proxy}`).not.toBeNull();
    });
});
