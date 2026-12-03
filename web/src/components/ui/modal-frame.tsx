/**
 * ModalFrame — the shared dialog shell behind `Modal` (ROK-1655 split).
 * Import `Modal` from './modal' in feature code; only `DiscardChangesConfirm`
 * renders the frame directly.
 */
import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/use-focus-trap';
import { useBodyScrollLock } from '../../hooks/use-body-scroll-lock';
import { Z_INDEX } from '../../lib/z-index';
import { useEscapeLayer } from '../../hooks/use-escape-layer';
import { OVERLAY_FOOTER_CLASS } from './overlay-footer';
import { FOCUS_RING } from './form-classes';

export interface ModalFrameProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: ReactNode;
    /** Override the default max-width (default: 'max-w-md') */
    maxWidth?: string;
    /**
     * Replace the body skin (default: 'p-4 overflow-y-auto'). The structural
     * 'flex-1 min-h-0' always applies so the body fills the space between the
     * header and the footer inside the 90dvh column.
     */
    bodyClassName?: string;
    /** Actions pinned below the scrolling body; never scrolls away (ROK-1655). */
    footer?: ReactNode;
    /** Element to focus on open instead of the first focusable (the close button) */
    initialFocusRef?: React.RefObject<HTMLElement | null>;
    /** Layer (default `Z_INDEX.MODAL`); a confirm over a stacked sheet goes above it (ROK-1738). */
    zIndex?: number | undefined;
    /** ROK-2068 — a request is in flight: Escape and the backdrop do nothing and × is disabled. */
    closeDisabled?: boolean | undefined;
    /** Focus target on close when the opener has left the DOM (ROK-2344, `useFocusTrap`). */
    returnFocusRef?: React.RefObject<HTMLElement | null> | undefined;
    /** Id of the element that describes the dialog (`aria-describedby`). */
    ariaDescribedBy?: string | undefined;
    /** `alertdialog` for a confirm that interrupts to ask (ROK-2344); default `dialog`. */
    role?: 'dialog' | 'alertdialog' | undefined;
}

const noop = (): void => {};

/** Escape closes only the top overlay (ROK-1738, `useEscapeLayer`), never the dialog under it too. */
function useModalEscape(isOpen: boolean, onClose: () => void) {
    useEscapeLayer(isOpen, onClose);
    // Ref-counted: a Modal stacked over an open sheet must not unlock the page on close (ROK-1640).
    useBodyScrollLock(isOpen);
}

const BODY_STRUCTURE = 'flex-1 min-h-0';
const DEFAULT_BODY_SKIN = 'p-4 overflow-y-auto';

function ModalFooter({ children }: { children: ReactNode }) {
    return (
        <div data-testid="modal-footer" className={OVERLAY_FOOTER_CLASS}>
            {children}
        </div>
    );
}

function ModalHeader({ titleId, title, onClose, disabled }: { titleId: string; title: string; onClose: () => void; disabled: boolean }) {
    return (
        <div className="shrink-0 flex items-center justify-between p-4 border-b border-edge">
            <h2 id={titleId} className="text-lg font-semibold text-foreground">{title}</h2>
            <button
                type="button"
                onClick={onClose}
                disabled={disabled}
                className={`flex items-center justify-center min-w-[44px] min-h-[44px] text-muted hover:text-foreground transition-colors rounded-lg hover:bg-panel disabled:opacity-50 disabled:pointer-events-none ${FOCUS_RING}`}
                aria-label="Close modal"
            >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
            </button>
        </div>
    );
}

/**
 * The unguarded dialog: portal, backdrop, focus trap, Escape, body scroll
 * lock, header, scrolling body and pinned footer. Every close path calls
 * `onClose` directly. Consumers use `Modal` (./modal), which adds the
 * ROK-1655 dirty-close guard on top; `DiscardChangesConfirm` uses this frame
 * directly so the confirm is never itself guarded (and no import cycle forms).
 * ROK-342: focus trap + ARIA dialog semantics.
 */
export function ModalFrame({
    isOpen, onClose: onCloseProp, title, children, maxWidth = 'max-w-md', bodyClassName, initialFocusRef, footer, zIndex = Z_INDEX.MODAL,
    closeDisabled = false, returnFocusRef, ariaDescribedBy, role = 'dialog',
}: ModalFrameProps) {
    const onClose = closeDisabled ? noop : onCloseProp;
    const titleId = useId();
    const trapRef = useFocusTrap<HTMLDivElement>(isOpen, initialFocusRef, returnFocusRef);

    useModalEscape(isOpen, onClose);

    if (!isOpen) return null;
    // `footer={cond && <Buttons />}` passes false when off — render no empty bar.
    const hasFooter = footer != null && typeof footer !== 'boolean';

    return createPortal(
        <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex }}>
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
            <div
                ref={trapRef}
                className={`relative flex flex-col bg-surface border border-edge rounded-xl shadow-2xl ${maxWidth} w-full mx-4 max-h-[90dvh] overflow-hidden`}
                role={role}
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={ariaDescribedBy}
                style={{ animation: 'modal-spring 350ms var(--spring-bounce) forwards' }}
            >
                <ModalHeader titleId={titleId} title={title} onClose={onClose} disabled={closeDisabled} />
                <div className={`${BODY_STRUCTURE} ${bodyClassName ?? DEFAULT_BODY_SKIN}`}>{children}</div>
                {hasFooter && <ModalFooter>{footer}</ModalFooter>}
            </div>
        </div>,
        document.body,
    );
}
