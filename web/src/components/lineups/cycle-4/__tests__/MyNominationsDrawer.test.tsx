/**
 * ROK-1444 (Codex P3) — roster-fit flags on the MOBILE nominations list.
 *
 * `ExistingNominations` is `hidden md:block`, so this drawer is the only
 * nominations list below the md breakpoint. Without a participant count
 * threaded through, outgrown co-op picks would be flagged on desktop and
 * silently unflagged on mobile.
 */
import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const media = vi.hoisted(() => ({ desktop: false }));
vi.mock('../../../../hooks/use-media-query', () => ({ useMediaQuery: () => media.desktop }));

import { renderWithProviders } from '../../../../test/render-helpers';
import { createMockEntry } from '../../../../test/lineup-factories';
import { MyNominationsDrawer } from '../MyNominationsDrawer';

function renderDrawer(participantCount?: number, onlineMax: number | null = 4) {
    renderWithProviders(
        <MyNominationsDrawer
            isOpen={true}
            onClose={vi.fn()}
            entries={[createMockEntry({ cooptimusOnlineMax: onlineMax })]}
            lineupId={7}
            participantCount={participantCount}
        />,
    );
}

describe('MyNominationsDrawer — roster fit (ROK-1444)', () => {
    it('flags a nomination the group has outgrown', () => {
        renderDrawer(6);
        expect(screen.getByTestId('nomination-fit-warning')).toHaveTextContent(
            /Fits 4 online · group is 6/,
        );
    });

    it('does not flag a game that still fits', () => {
        renderDrawer(4);
        expect(
            screen.queryByTestId('nomination-fit-warning'),
        ).not.toBeInTheDocument();
    });

    it('stays silent when the roster size is unknown', () => {
        renderDrawer(undefined);
        expect(
            screen.queryByTestId('nomination-fit-warning'),
        ).not.toBeInTheDocument();
    });

    it('stays silent for a never-synced game', () => {
        renderDrawer(99, null);
        expect(
            screen.queryByTestId('nomination-fit-warning'),
        ).not.toBeInTheDocument();
    });
});

function Harness() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Nominations · 0</button>
            <MyNominationsDrawer isOpen={open} onClose={() => setOpen(false)} entries={[]} lineupId={7} />
        </>
    );
}

describe('MyNominationsDrawer — shared overlay (ROK-2344)', () => {
    afterEach(() => { media.desktop = false; });

    it('phone: a sheet dialog named "Nominations"; Escape closes it and focus returns to the opener', async () => {
        const user = userEvent.setup();
        renderWithProviders(<Harness />);
        const opener = screen.getByRole('button', { name: 'Nominations · 0' });
        await user.click(opener);
        const dialog = screen.getByRole('dialog', { name: 'Nominations' });
        expect(dialog).toContainElement(screen.getByTestId('my-nominations-drawer'));
        expect(dialog).toHaveTextContent('No nominations yet');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => expect(opener).toHaveFocus());
    });

    it('desktop (≥1024px): the shared Modal, aria-modal, closed by Escape with focus back on the opener', async () => {
        media.desktop = true;
        const user = userEvent.setup();
        renderWithProviders(<Harness />);
        const opener = screen.getByRole('button', { name: 'Nominations · 0' });
        await user.click(opener);
        expect(screen.getByRole('dialog', { name: 'Nominations' })).toHaveAttribute('aria-modal', 'true');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => expect(opener).toHaveFocus());
    });
});
