/**
 * ROK-2344 (UX audit D2): the tiebreaker prompt renders through the shared
 * `Modal` — a named dialog, Escape closes it, focus returns to the opener —
 * and Escape does nothing while a request is in flight.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TiebreakerPromptModal } from './TiebreakerPromptModal';

const pending = { start: false, dismiss: false };
vi.mock('../../../hooks/use-tiebreaker', () => ({
    useStartTiebreaker: () => ({ mutate: vi.fn(), isPending: pending.start }),
    useDismissTiebreaker: () => ({ mutate: vi.fn(), isPending: pending.dismiss }),
}));

function Harness({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = useState(false);
    const close = () => { onClose(); setOpen(false); };
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Open prompt</button>
            {open && <TiebreakerPromptModal lineupId={1} lineupTitle="Friday" tiebreaker={null} onClose={close} />}
        </>
    );
}

function openPrompt(onClose = vi.fn()) {
    render(<Harness onClose={onClose} />);
    const opener = screen.getByRole('button', { name: 'Open prompt' });
    opener.focus();
    fireEvent.click(opener);
    return { opener, onClose };
}

describe('TiebreakerPromptModal — shared Modal', () => {
    beforeEach(() => { pending.start = false; pending.dismiss = false; });

    it('is a dialog named by its heading, with the three choices', () => {
        openPrompt();
        const dialog = screen.getByRole('dialog', { name: 'Games tied in Friday' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(screen.getByRole('button', { name: 'Bracket Tournament' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Veto Elimination' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Dismiss/ })).toBeInTheDocument();
    });

    it('Escape closes it and focus returns to the opener', async () => {
        const { opener, onClose } = openPrompt();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(opener));
    });

    it('Escape does nothing while a start request is in flight', () => {
        pending.start = true;
        const { onClose } = openPrompt();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose, 'an in-flight request must show its outcome').not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Close modal' })).toBeDisabled();
    });
});
