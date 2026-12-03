/**
 * `useConfirm()` — a promise-based `ConfirmDialog` (ROK-2344). Render
 * `confirmDialog` once in the component and await `confirm(options)`:
 *
 *     const { confirm, confirmDialog } = useConfirm();
 *     if (!(await confirm({ title: 'Delete Thrall?', message, destructive: true }))) return;
 *
 * Resolves `true` on the confirm button and `false` on Cancel, ×, Escape or
 * the backdrop. A second `confirm()` while one is open answers the first
 * `false`; unmounting answers a pending one `false`, so no caller hangs.
 */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { ConfirmDialog, type ConfirmOptions } from './confirm-dialog';

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export interface UseConfirmResult {
    confirm: ConfirmFn;
    /** Render this once; it is closed until `confirm()` is called. */
    confirmDialog: JSX.Element;
}

/** See file docstring. */
export function useConfirm(): UseConfirmResult {
    const [options, setOptions] = useState<ConfirmOptions | null>(null);
    const resolverRef = useRef<((answer: boolean) => void) | null>(null);

    const settle = useCallback((answer: boolean) => {
        const resolve = resolverRef.current;
        resolverRef.current = null;
        setOptions(null);
        resolve?.(answer);
    }, []);

    const confirm = useCallback<ConfirmFn>((next) => {
        resolverRef.current?.(false);
        setOptions(next);
        return new Promise<boolean>((resolve) => { resolverRef.current = resolve; });
    }, []);

    useEffect(() => () => { resolverRef.current?.(false); resolverRef.current = null; }, []);

    const confirmDialog = (
        <ConfirmDialog
            isOpen={options !== null}
            title={options?.title ?? ''}
            message={options?.message ?? ''}
            confirmLabel={options?.confirmLabel}
            cancelLabel={options?.cancelLabel}
            destructive={options?.destructive}
            returnFocusRef={options?.returnFocusRef}
            onConfirm={() => settle(true)}
            onCancel={() => settle(false)}
        />
    );
    return { confirm, confirmDialog };
}
