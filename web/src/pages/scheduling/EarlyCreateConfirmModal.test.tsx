/**
 * Lock-in confirm copy (ROK-1604 AC2): the DM deep link opens this modal even
 * when the majority threshold is met, so it needs a neutral variant.
 */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EarlyCreateConfirmModal } from './EarlyCreateConfirmModal';

function renderModal(distinctVoters: number, memberCount: number, isReschedule = false) {
    return render(
        <EarlyCreateConfirmModal
            distinctVoters={distinctVoters}
            memberCount={memberCount}
            isReschedule={isReschedule}
            timeLabel="Fri 8:00 PM"
            onCancel={vi.fn()}
            onConfirm={vi.fn()}
        />,
    );
}

describe('EarlyCreateConfirmModal', () => {
    it('below majority keeps the early-lock warning', () => {
        renderModal(1, 5);
        expect(screen.getByText('Create event below majority?')).toBeInTheDocument();
        expect(screen.getByText(/Only 1 of 5 participants/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Create anyway' })).toBeInTheDocument();
    });

    it('below majority on a reschedule poll says Reschedule, not Create event (ruling 2026-11-13)', () => {
        renderModal(1, 5, true);
        expect(screen.getByText('Reschedule below majority?')).toBeInTheDocument();
        expect(screen.getByText('Only 1 of 5 participants picked this time. Reschedule anyway?')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reschedule anyway' })).toBeInTheDocument();
        expect(screen.queryByText(/Create event/)).not.toBeInTheDocument();
    });

    it('threshold met on a reschedule poll keeps the neutral lock-in copy', () => {
        renderModal(3, 4, true);
        expect(screen.getByText('Lock in Fri 8:00 PM for everyone?')).toBeInTheDocument();
        expect(screen.queryByText(/below majority/)).not.toBeInTheDocument();
    });

    it('threshold met shows the neutral lock-in copy', () => {
        renderModal(3, 4);
        expect(screen.getByText('Lock in Fri 8:00 PM for everyone?')).toBeInTheDocument();
        // ROK-1617 follow-up (item C, operator step-7 FAIL): the number counts
        // supporters of THIS time, so the modal says "picked this time" like
        // the leader card and the API's own comment — not "have voted on",
        // which read as "have answered the poll at all".
        expect(screen.getByText('3 of 4 participants picked this time.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Lock in' })).toBeInTheDocument();
        expect(screen.queryByText(/below majority/)).not.toBeInTheDocument();
    });

    // Codex P2 (2026-11-14): on phone the Poll actions BottomSheet closes
    // before Lock opens this confirm, releasing the sheet's body lock — so the
    // confirm must hold its own, or the page scrolls behind it.
    it('locks body scroll while open and releases it on unmount', () => {
        const { unmount } = renderModal(1, 5);
        expect(document.body.style.overflow).toBe('hidden');
        unmount();
        expect(document.body.style.overflow).toBe('');
    });

    // ROK-2344 (UX audit D2): drawn by the shared Modal, not a hand-rolled overlay.
    it('is a dialog named by its title and described by its body, with Cancel focused', async () => {
        renderModal(1, 5);
        const dialog = screen.getByRole('dialog', { name: 'Create event below majority?' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toHaveAccessibleDescription('Only 1 of 5 participants picked this time. Create event anyway?');
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })));
    });

    it('Escape cancels and focus returns to the opener', async () => {
        const onCancel = vi.fn();
        function Harness() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>Lock this time</button>
                    {open && (
                        <EarlyCreateConfirmModal distinctVoters={1} memberCount={5} timeLabel="Fri 8:00 PM"
                            onCancel={() => { onCancel(); setOpen(false); }} onConfirm={vi.fn()} />
                    )}
                </>
            );
        }
        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'Lock this time' });
        opener.focus();
        fireEvent.click(opener);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onCancel).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(opener));
    });
});
