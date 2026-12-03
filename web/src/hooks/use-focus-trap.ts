import { useEffect, useRef, useCallback } from 'react';

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Traps keyboard focus within a container element.
 * Tab cycles through focusable elements; Shift+Tab cycles backwards.
 * Restores focus to the previously focused element on unmount.
 *
 * @param active Whether the trap is currently active (e.g. modal is open)
 * @param initialFocusRef Element to focus on activation instead of the
 *   container's first focusable element
 * @returns ref to attach to the container element
 */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
    // An explicit tabIndex -1 control (a pointer-only story tap zone) is never
    // reached by Tab; counting it made a slide's Shift+Tab escape the dialog (ROK-2187).
    return Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ).filter((el) => el.offsetParent !== null && el.getAttribute('tabindex') !== '-1');
}

/** True when no tabbable element lies after (`back`: before) `active` — the browser's Tab would leave. */
function tabLeaves(active: Element, focusable: HTMLElement[], back: boolean): boolean {
    const side = back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    return !focusable.some((el) => (active.compareDocumentPosition(el) & side) !== 0);
}

function handleTabTrap(e: KeyboardEvent, container: HTMLElement): void {
    const focusable = getFocusableElements(container);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) { e.preventDefault(); return; }

    const active = document.activeElement;
    // Focus on a non-tabbable element inside (a tabIndex=-1 story slide):
    // wrap only when the browser's own Tab would leave the container.
    if (active && container.contains(active) && !focusable.some((el) => el === active)) {
        if (!tabLeaves(active, focusable, e.shiftKey)) return;
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
    }
    if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
    }
}

/**
 * Move focus into the container on activation — unless it is already inside
 * (an autoFocus input, or someone who typed within the first frame): moving
 * it would blur that field, and a Combobox closes its popup on blur (ROK-1647).
 */
function focusInitial(container: HTMLElement, initialFocusRef?: React.RefObject<HTMLElement | null>): void {
    if (container.contains(document.activeElement)) return;
    if (initialFocusRef?.current) {
        initialFocusRef.current.focus();
        return;
    }
    getFocusableElements(container)[0]?.focus();
}

/**
 * Tab / Shift+Tab only: keeps keyboard focus cycling inside `containerRef`
 * while `active` and focus is inside it. It neither moves focus in nor restores it on close — for an
 * overlay that owns those itself (`BottomSheet`'s ROK-1650 hand-off guard).
 */
export function useTabTrap(active: boolean, containerRef: React.RefObject<HTMLElement | null>): void {
    useEffect(() => {
        if (!active) return;
        const onKeyDown = (e: KeyboardEvent) => {
            const container = containerRef.current;
            // Only trap focus the container owns: a nested dialog (its own trap)
            // must keep its Tab even when this container has nothing focusable.
            if (e.key !== 'Tab' || !container || !container.contains(document.activeElement)) return;
            handleTabTrap(e, container);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [active, containerRef]);
}

/**
 * Return focus to the opener on close. When the opener is gone — it left the
 * DOM, or focus was already on `<body>` because the opener unmounted as the
 * dialog opened (a phone actions panel that closes itself, ROK-2344) — focus
 * `fallbackRef` instead, so keyboard and screen-reader users are not dropped
 * at the top of the page.
 */
function restoreFocus(previous: HTMLElement | null, fallbackRef?: React.RefObject<HTMLElement | null>): void {
    const lost = !previous || !previous.isConnected || previous === document.body;
    const target = lost ? (fallbackRef?.current ?? previous) : previous;
    target?.focus();
}

/**
 * @param returnFocusRef Pass a STABLE ref (useRef), not an inline object: it is an
 *   effect dependency, so a new object each render re-runs the trap.
 *   Where focus goes on close when the opener no longer
 *   exists (see `restoreFocus`); the opener always wins while it is in the DOM.
 */
export function useFocusTrap<T extends HTMLElement = HTMLDivElement>(
    active: boolean,
    initialFocusRef?: React.RefObject<HTMLElement | null>,
    returnFocusRef?: React.RefObject<HTMLElement | null>,
) {
    const containerRef = useRef<T>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    const handleKeyDown = useCallback((e: KeyboardEvent) => {
        if (e.key !== 'Tab' || !containerRef.current) return;
        handleTabTrap(e, containerRef.current);
    }, []);

    useEffect(() => {
        if (!active) return;
        previousFocusRef.current = document.activeElement as HTMLElement;
        document.addEventListener('keydown', handleKeyDown);

        const timer = requestAnimationFrame(() => {
            if (containerRef.current) focusInitial(containerRef.current, initialFocusRef);
        });

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            cancelAnimationFrame(timer);
            restoreFocus(previousFocusRef.current, returnFocusRef);
        };
    }, [active, handleKeyDown, initialFocusRef, returnFocusRef]);

    return containerRef;
}
