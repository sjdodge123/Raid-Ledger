/**
 * Textarea — the shared multi-line field (ROK-1646, spike ROK-1644 §4.4).
 *
 * - The frame is `FIELD_FRAME` (tokens, `rounded-lg`, success focus ring,
 *   `text-base` below `lg`). The 44px floor stays: it is a no-op at 2+ rows and
 *   keeps a 1-row textarea a real touch target.
 * - Every native attribute passes through (`value`, `onChange`, `rows`,
 *   `maxLength`, `name`, `disabled`), and the ref is forwarded.
 * - `showCount` + `maxLength` renders the shared `CharCounter` (`n/max`,
 *   `text-xs text-dim`) under the box, always, and adds it to `aria-describedby`. It is NOT live:
 *   a separate `sr-only` polite region says "N characters left" only near the
 *   limit (the last 10% of `maxLength`, at most 20 characters).
 * - `fieldSize` (`md` default / `lg` / `sm`) swaps the padding, as on `Input`.
 *   It counts `value` when controlled, and tracks input itself when not.
 * - `resize`: `'y'` (default) or `'none'`.
 * - Inside a `Field` it takes the id / describedby / invalid / required wiring.
 * - `locked` (ROK-2458, the `Input` `locked` look of ROK-2411) is text the user
 *   cannot edit here because something else writes it (a preview): native
 *   `readOnly`, a dashed border and no fill via `data-locked` +
 *   `data-[locked=true]:` variants, no resize handle, and the box grows to fit
 *   its text (`field-sizing: content`, plus a scrollHeight fallback) so it
 *   never clips or scrolls.
 */
import {
    forwardRef, useCallback, useId, useImperativeHandle, useLayoutEffect, useRef, useState,
    type ChangeEvent, type ForwardedRef, type TextareaHTMLAttributes,
} from 'react';
import { FIELD_FRAME_BASE, FIELD_PAD, type FieldSize } from './form-classes';
import { useFieldControlProps } from './field-context';
import { CharCounter } from './char-counter';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
    invalid?: boolean;
    /** Show an `n/maxLength` counter. Needs `maxLength`. */
    showCount?: boolean;
    resize?: 'none' | 'y';
    fieldSize?: FieldSize;
    /** Read-only text written elsewhere: dashed border, no fill, no resize, grows to fit. */
    locked?: boolean | undefined;
}

/** Always emitted; only paints when the textarea carries `data-locked="true"`. */
const LOCKED_FRAME = 'data-[locked=true]:bg-transparent data-[locked=true]:border-dashed';
/** A locked box sizes to its content; never a scrollbar. */
const LOCKED_FIT = 'resize-none overflow-hidden [field-sizing:content]';

/** Locked only: sets the height to the content (browsers without `field-sizing`), again on width changes. */
function useFitToContent(locked: boolean, value: unknown, ref: ForwardedRef<HTMLTextAreaElement>) {
    const node = useRef<HTMLTextAreaElement | null>(null);
    // The checkbox.tsx idiom: the forwarded ref sees the same element the local ref holds.
    useImperativeHandle(ref, () => node.current as HTMLTextAreaElement, []);
    const fit = useCallback((): void => {
        const el = node.current;
        if (!locked || el === null || el.scrollHeight === 0) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    }, [locked]);
    useLayoutEffect(fit, [fit, value]);
    useLayoutEffect(() => {
        const el = node.current;
        if (!locked || el === null || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(() => fit());
        observer.observe(el);
        return () => observer.disconnect();
    }, [locked, fit]);
    return node;
}

/** Current length: the controlled value when there is one, else what the user typed. */
function useLength(p: Pick<TextareaProps, 'value' | 'defaultValue' | 'onChange'>) {
    const [typed, setTyped] = useState(() => String(p.defaultValue ?? '').length);
    const onChange = (e: ChangeEvent<HTMLTextAreaElement>): void => {
        setTyped(e.target.value.length);
        p.onChange?.(e);
    };
    const length = p.value !== undefined ? String(p.value).length : typed;
    return { length, onChange };
}

/** The shared textarea. See the file header for the contract. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(props, ref) {
    const { invalid, showCount, resize, fieldSize, locked, className, id, onChange, maxLength, readOnly,
        'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, 'aria-required': ariaRequired, ...rest } = props;
    const countId = `${useId()}-count`;
    const counted = !!showCount && maxLength !== undefined;
    const { length, onChange: handleChange } = useLength({ value: rest.value, defaultValue: rest.defaultValue, onChange });
    const a11y = useFieldControlProps({
        id, invalid, 'aria-invalid': ariaInvalid, 'aria-required': ariaRequired,
        'aria-describedby': [counted ? countId : '', describedBy ?? ''].filter(Boolean).join(' ') || undefined,
    });
    const setRef = useFitToContent(!!locked, rest.value, ref);
    const sizing = locked ? LOCKED_FIT : resize === 'none' ? 'resize-none' : 'resize-y';
    const cls = [FIELD_FRAME_BASE, FIELD_PAD[fieldSize ?? 'md'], sizing, LOCKED_FRAME, className ?? ''].filter(Boolean).join(' ');
    const box = (
        <textarea ref={setRef} {...rest} {...a11y} maxLength={maxLength} onChange={handleChange} className={cls}
            readOnly={locked || readOnly} data-locked={locked ? 'true' : undefined} />
    );
    if (!counted) return box;
    return (
        <div className="w-full">
            {box}
            <CharCounter id={countId} length={length} max={maxLength} testId="textarea-count" />
        </div>
    );
});
