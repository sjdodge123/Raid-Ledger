/**
 * ConfirmDialog — the themed replacement for the browser's `confirm()`
 * (ROK-2344, UX audit D1/L14). The native prompt is unthemed, blocks the main
 * thread and is a SILENT NO-OP in embedded browser panes, webviews and PWAs
 * that suppress it, so `web/src` never calls it (`confirm-dialog.guard.test.ts`).
 *
 * No new shell: it is the shared `Modal` (portal, focus trap, Escape layer,
 * ref-counted scroll lock, focus returned to the opener on close) with the
 * `Button` primitive's secondary + primary/destructive pair, the same shape as
 * `DiscardChangesConfirm`. Like that confirm it stays a centred dialog on a
 * phone: a two-button question is not a panel, so §4.4's sheet split does not
 * apply. Cancel is focused on open, so Enter never confirms by accident. It is
 * an `alertdialog` described by its message, so a screen reader reads the
 * question, not only the title.
 *
 * Call sites use `useConfirm()` (./use-confirm) for a promise:
 * `if (!(await confirm({ title, message }))) return;`
 */
import { useId, useRef, type JSX, type ReactNode, type RefObject } from 'react';
import { Modal } from './modal';
import { Button } from './button';

/** What one confirmation asks. Only `title` and `message` are required. */
export interface ConfirmOptions {
    title: string;
    /** The question in the caller's words; newlines are kept. */
    message: ReactNode;
    /** Default "Confirm". */
    confirmLabel?: string | undefined;
    /** Default "Cancel". */
    cancelLabel?: string | undefined;
    /** Paints the confirm button `destructive` (delete, clear, ban, cancel a poll). */
    destructive?: boolean | undefined;
    /**
     * Focus target on close when the opener is gone — e.g. the card's kebab
     * when Delete sat in a phone panel that closes as the dialog opens.
     */
    returnFocusRef?: RefObject<HTMLElement | null> | undefined;
}

export interface ConfirmDialogProps extends ConfirmOptions {
    isOpen: boolean;
    /** The confirm button. */
    onConfirm: () => void;
    /** Cancel, ×, Escape and the backdrop. */
    onCancel: () => void;
}

/** See file docstring. */
export function ConfirmDialog({
    isOpen, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', destructive = false, onConfirm, onCancel,
    returnFocusRef,
}: ConfirmDialogProps): JSX.Element {
    const cancelRef = useRef<HTMLButtonElement>(null);
    const messageId = useId();
    return (
        <Modal isOpen={isOpen} onClose={onCancel} title={title} initialFocusRef={cancelRef} role="alertdialog"
            ariaDescribedBy={messageId} returnFocusRef={returnFocusRef}>
            <div data-testid="confirm-dialog">
                <p id={messageId} className="text-sm text-muted whitespace-pre-line">{message}</p>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <Button ref={cancelRef} variant="secondary" data-testid="confirm-dialog-cancel" onClick={onCancel}>
                        {cancelLabel}
                    </Button>
                    <Button
                        variant={destructive ? 'destructive' : 'primary'}
                        data-testid="confirm-dialog-confirm"
                        onClick={onConfirm}
                    >
                        {confirmLabel}
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
