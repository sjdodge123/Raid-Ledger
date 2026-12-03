import { useEffect, useRef, type RefObject } from 'react';

/**
 * Closes an open popover menu on an outside mousedown or Escape; attach the ref to the trigger's wrapper.
 * `escape: false` leaves Escape to the caller — e.g. a `useEscapeLayer` layer, so inside a Modal one
 * Escape closes only the menu (a document listener here would close it, then the Modal too).
 */
export function useMenuDismiss(open: boolean, close: () => void, { escape = true }: { escape?: boolean } = {}): RefObject<HTMLDivElement | null> {
    const rootRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const onClick = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(); };
        const onKey = (e: KeyboardEvent) => { if (escape && e.key === 'Escape') close(); };
        document.addEventListener('mousedown', onClick);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onClick); document.removeEventListener('keydown', onKey); };
    }, [open, close, escape]);
    return rootRef;
}
