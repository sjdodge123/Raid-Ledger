/**
 * ROK-2344 — ConfirmDialog + useConfirm: the themed replacement for the
 * browser's confirm(). Confirm resolves true; Cancel, Escape and the backdrop
 * resolve false; the destructive variant paints the confirm red; focus starts
 * on Cancel and returns to the opener on close; it is an alertdialog described
 * by its message.
 */
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { useConfirm } from './use-confirm';
import type { ConfirmOptions } from './confirm-dialog';

const DELETE: ConfirmOptions = {
    title: 'Delete Thrall?',
    message: 'Are you sure you want to delete Thrall?',
    confirmLabel: 'Delete',
    destructive: true,
};

function Harness({ options = DELETE, onAnswer }: { options?: ConfirmOptions; onAnswer: (v: boolean) => void }) {
    const { confirm, confirmDialog } = useConfirm();
    const [last, setLast] = useState('none');
    const ask = async () => {
        const answer = await confirm(options);
        setLast(String(answer));
        onAnswer(answer);
    };
    return (
        <>
            <button type="button" onClick={() => void ask()}>Open</button>
            <span data-testid="last">{last}</span>
            {confirmDialog}
        </>
    );
}

async function openDialog(onAnswer = vi.fn(), options?: ConfirmOptions) {
    const utils = render(<Harness onAnswer={onAnswer} {...(options ? { options } : {})} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByRole('alertdialog', { name: (options ?? DELETE).title });
    return { ...utils, opener, onAnswer };
}

describe('ConfirmDialog / useConfirm (ROK-2344)', () => {
    it('shows the title and message and resolves true on confirm', async () => {
        const { onAnswer } = await openDialog();
        expect(screen.getByText('Are you sure you want to delete Thrall?')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('resolves false on Cancel', async () => {
        const { onAnswer } = await openDialog();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('resolves false on Escape', async () => {
        const { onAnswer } = await openDialog();
        fireEvent.keyDown(window, { key: 'Escape' });
        await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('paints the confirm destructive only when asked', async () => {
        await openDialog();
        expect(screen.getByTestId('confirm-dialog-confirm').className).toContain('bg-red-600');
    });

    it('defaults to a primary "Confirm" button and a "Cancel" button', async () => {
        await openDialog(vi.fn(), { title: 'Publish plan?', message: 'A Discord poll will be posted.' });
        const confirmBtn = screen.getByTestId('confirm-dialog-confirm');
        expect(confirmBtn).toHaveTextContent('Confirm');
        expect(confirmBtn.className).toContain('bg-emerald-600');
        expect(confirmBtn.className).not.toContain('bg-red-600');
        expect(screen.getByTestId('confirm-dialog-cancel')).toHaveTextContent('Cancel');
    });

    it('focuses Cancel on open and returns focus to the opener on close', async () => {
        const { opener } = await openDialog();
        await waitFor(() => expect(screen.getByTestId('confirm-dialog-cancel')).toHaveFocus());
        fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
        await waitFor(() => expect(opener).toHaveFocus());
    });

    it('is an alertdialog named by its title and described by its message', async () => {
        await openDialog();
        const dialog = screen.getByRole('alertdialog', { name: DELETE.title });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toHaveAccessibleDescription('Are you sure you want to delete Thrall?');
    });

    it('answers a pending confirm false when the component unmounts', async () => {
        const { unmount, onAnswer } = await openDialog();
        act(() => unmount());
        await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
    });
});
