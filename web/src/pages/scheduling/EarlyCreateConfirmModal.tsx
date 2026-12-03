/**
 * Lock-in confirmation modal. Below the majority-voter threshold it warns
 * about an early Create/Reschedule (ROK-1121); at or above it (only reachable
 * via the DM `?lock=` deep link, ROK-1604) it asks a neutral "lock in?".
 *
 * ROK-1617 follow-up (item C): both branches say "picked this time", never
 * "have voted on this time" — `distinctVoters` counts the supporters of THIS
 * slot, which is what the leading card and the API comment already call it.
 */
import { useId, useRef, type JSX, type RefObject } from 'react';
import { Modal } from '../../components/ui/modal';
import { Button } from '../../components/ui/button';
import { computeRequiredVoters } from './threshold';

interface EarlyCreateConfirmModalProps {
    distinctVoters: number;
    memberCount: number;
    /** Human-readable slot time for the neutral variant's title. */
    timeLabel: string;
    /**
     * ROK-1610: `expired` is the post-deadline organiser lock-in. It never
     * warns about an early create — the deadline is behind us — it names who
     * the lock-in signs up, which is the slot's voters and nobody else.
     */
    variant?: 'lock' | 'expired';
    /**
     * The poll reschedules an existing event (`match.linkedEventId`), so the
     * below-majority warning says "Reschedule", not "Create event" (operator
     * ruling 2026-11-13). Normal scheduling polls keep the create copy.
     */
    isReschedule?: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}

interface ModalCopy {
    title: string;
    body: string;
    confirm: string;
}

/** The early-lock warning: "Create event" for a new event, "Reschedule" for a moved one. */
function belowMajorityCopy(distinctVoters: number, memberCount: number, isReschedule: boolean): ModalCopy {
    const picked = `Only ${distinctVoters} of ${memberCount} participants picked this time.`;
    if (isReschedule) {
        return { title: 'Reschedule below majority?', body: `${picked} Reschedule anyway?`, confirm: 'Reschedule anyway' };
    }
    return { title: 'Create event below majority?', body: `${picked} Create event anyway?`, confirm: 'Create anyway' };
}

/** Pick early-lock or neutral copy from the (fresh) voter counts. */
function modalCopy(props: EarlyCreateConfirmModalProps): ModalCopy {
    const { distinctVoters, memberCount, timeLabel } = props;
    if (props.variant === 'expired') {
        return {
            title: `Schedule ${timeLabel}?`,
            body: `${distinctVoters} of ${memberCount} picked this time — they get signed up and a Discord card.`,
            confirm: 'Schedule it',
        };
    }
    if (distinctVoters < computeRequiredVoters(memberCount)) {
        return belowMajorityCopy(distinctVoters, memberCount, props.isReschedule === true);
    }
    return {
        title: `Lock in ${timeLabel} for everyone?`,
        body: `${distinctVoters} of ${memberCount} participants picked this time.`,
        confirm: 'Lock in',
    };
}

/** Cancel + confirm pair for the pinned footer; Cancel takes focus so Enter never confirms by accident. */
function ConfirmActions({ confirmLabel, cancelRef, onCancel, onConfirm }: {
    confirmLabel: string;
    cancelRef: RefObject<HTMLButtonElement | null>;
    onCancel: () => void;
    onConfirm: () => void;
}): JSX.Element {
    return (
        <>
            <Button ref={cancelRef} variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button onClick={onConfirm}>{confirmLabel}</Button>
        </>
    );
}

/**
 * Confirm dialog rendered from `useSchedulingLock().pendingSlot`. Callers
 * mount it only while a lock is pending. ROK-2344 (UX audit D2): drawn by the
 * shared `Modal`, whose ref-counted body scroll lock holds for its whole
 * lifetime — on phone the Poll actions `BottomSheet` closes (releasing its
 * lock) before this opens (Codex P2). Escape, × and the backdrop cancel. It
 * keeps `role="dialog"` (not `ConfirmDialog`'s `alertdialog`): the lock-in
 * smoke specs and the dialog-stack test find it by that role.
 */
export function EarlyCreateConfirmModal(
    props: EarlyCreateConfirmModalProps,
): JSX.Element {
    const cancelRef = useRef<HTMLButtonElement>(null);
    const bodyId = useId();
    const copy = modalCopy(props);
    return (
        <Modal isOpen onClose={props.onCancel} title={copy.title} initialFocusRef={cancelRef} ariaDescribedBy={bodyId}
            footer={<ConfirmActions confirmLabel={copy.confirm} cancelRef={cancelRef} onCancel={props.onCancel} onConfirm={props.onConfirm} />}>
            <p id={bodyId} className="text-sm text-muted">{copy.body}</p>
        </Modal>
    );
}
