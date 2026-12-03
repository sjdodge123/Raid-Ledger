/**
 * ROK-2344 (UX audit D2): the tiebreaker prompt renders through the shared
 * `Modal` — a named dialog — and keeps its old semantics: never dismissible
 * (`closeDisabled` always: no Escape, backdrop or × close). Dismiss closes it
 * and focus returns to the opener.
 */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TiebreakerPromptModal } from './TiebreakerPromptModal';

type MutateOpts = { onSuccess?: () => void } | undefined;
const succeed = (_vars: unknown, opts: MutateOpts) => opts?.onSuccess?.();
vi.mock('../../../hooks/use-tiebreaker', () => ({
    useStartTiebreaker: () => ({ mutate: succeed, isPending: false }),
    useDismissTiebreaker: () => ({ mutate: succeed, isPending: false }),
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
    it('is a dialog named by its heading, with the three choices', () => {
        openPrompt();
        const dialog = screen.getByRole('dialog', { name: 'Games tied in Friday' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(screen.getByRole('button', { name: 'Bracket Tournament' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Veto Elimination' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Dismiss/ })).toBeInTheDocument();
    });

    it('is never dismissible: Escape and the backdrop do nothing and × is disabled', () => {
        const { onClose } = openPrompt();
        const backdrop = document.querySelector('.fixed > [aria-hidden="true"]');
        expect(backdrop, 'Modal backdrop').not.toBeNull();
        if (backdrop) fireEvent.click(backdrop);
        expect(onClose, 'a backdrop click must not close the prompt').not.toHaveBeenCalled();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose, 'Escape must not close the prompt').not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'Games tied in Friday' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Close modal' })).toBeDisabled();
    });

    it('Dismiss closes it and focus returns to the opener', async () => {
        const { opener, onClose } = openPrompt();
        fireEvent.click(screen.getByRole('button', { name: /Dismiss/ }));
        expect(onClose).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(opener));
    });
});
