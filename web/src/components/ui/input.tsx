/**
 * Input — the shared text input (ROK-1646, spike ROK-1644 §4.3).
 *
 * - The frame is `FIELD_FRAME_BASE` + `FIELD_PAD[fieldSize]` from
 *   `form-classes.ts`: tokens only, 44px minimum, `text-base` below `lg` (stops
 *   iOS Safari zooming on focus), `rounded-lg`, focus-visible ring on `success`.
 * - `fieldSize`, not `size`: the native `size?: number` attribute would clash.
 * - Inside a `Field` it picks up `id`, `aria-describedby`, `aria-invalid` and
 *   `aria-required` from context (`useFieldControlProps`).
 * - `success` paints the border `success` (a confirmed value, ROK-1701) via
 *   `data-success` + a `data-[success=true]:` variant, which outranks the
 *   frame's `border-edge` without tailwind-merge. Invalid always wins.
 * - `leading` is a decorative icon slot (pointer-events off, `text-muted`);
 *   `trailing` is interactive (a show/hide or copy button). A bare input
 *   renders no wrapper, so it drops into flex rows unchanged. Their padding
 *   comes from `LEADING_PAD` / `TRAILING_PAD`, per `fieldSize`.
 * - `locked` (ROK-2411) is a value the user cannot edit here because it is
 *   bound elsewhere (a verified Twitch channel): native `readOnly`, a dashed
 *   border and no fill, via `data-locked` + `data-[locked=true]:` variants
 *   (same outranking trick as `success`). A locked field's `trailing` slot
 *   holds a status chip, so it reserves `LOCKED_TRAILING_PAD` instead.
 */
import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { FIELD_FRAME_BASE, FIELD_PAD, type FieldSize } from './form-classes';
import { useFieldControlProps } from './field-context';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
    invalid?: boolean | undefined;
    fieldSize?: FieldSize | undefined;
    leading?: ReactNode;
    trailing?: ReactNode;
    /** Monospace text — ids, codes, URLs, numeric readouts. */
    mono?: boolean | undefined;
    /** Success border for a confirmed value. Ignored while invalid. */
    success?: boolean | undefined;
    /** Read-only, bound value: dashed border, no fill; `trailing` gets room for a StatusChip. */
    locked?: boolean | undefined;
}

const DATE_TIME_TYPES = new Set(['date', 'time', 'datetime-local', 'month', 'week']);

/**
 * ROK-1690: iPadOS draws date/time inputs as native controls with their own
 * minimum width, which can spill out of a half-width grid cell into its
 * neighbour. Opting out of the native appearance lets `w-full` hold; the
 * value is left-aligned like every other field (iOS centres it).
 */
const DATE_TIME_GUARD = 'min-w-0 appearance-none [&::-webkit-date-and-time-value]:text-left';

/**
 * Padding that clears the `leading` icon / `trailing` button, per size. `sm`
 * repeats it at `lg:`: FIELD_PAD.sm's `lg:px-2` is a responsive variant, so in
 * the generated CSS it sorts after (and beats) a bare `pl-10` / `pr-14`, and
 * the text ran under the magnifier. Inside one variant `pl`/`pr` sort after
 * `px`, so `lg:pl-10` wins over `lg:px-2` exactly as `pl-10` wins over `px-3`.
 * Literal strings — Tailwind only generates classes it can see in source.
 */
const LEADING_PAD: Record<FieldSize, string> = { md: 'pl-10', lg: 'pl-10', sm: 'pl-10 lg:pl-10' };
const TRAILING_PAD: Record<FieldSize, string> = { md: 'pr-14', lg: 'pr-14', sm: 'pr-14 lg:pr-14' };

/** A locked field's trailing StatusChip (~6rem) needs more room than a 44px button. */
const LOCKED_TRAILING_PAD: Record<FieldSize, string> = { md: 'pr-28', lg: 'pr-28', sm: 'pr-28 lg:pr-28' };

/** Always emitted; only paints when the input carries `data-success="true"`. */
const SUCCESS_BORDER = 'data-[success=true]:border-success';

/** Always emitted; only paints when the input carries `data-locked="true"`. */
const LOCKED_FRAME = 'data-[locked=true]:bg-transparent data-[locked=true]:border-dashed';

type ClassInputs = Pick<InputProps, 'type' | 'fieldSize' | 'leading' | 'trailing' | 'mono' | 'locked' | 'className'>;

function trailingPad(p: ClassInputs, size: FieldSize): string {
    if (!p.trailing) return '';
    return p.locked ? LOCKED_TRAILING_PAD[size] : TRAILING_PAD[size];
}

function inputClass(p: ClassInputs): string {
    const size = p.fieldSize ?? 'md';
    return [
        FIELD_FRAME_BASE,
        FIELD_PAD[size],
        p.type && DATE_TIME_TYPES.has(p.type) ? DATE_TIME_GUARD : '',
        p.leading ? LEADING_PAD[size] : '',
        trailingPad(p, size),
        p.mono ? 'font-mono' : '',
        SUCCESS_BORDER,
        LOCKED_FRAME,
        p.className ?? '',
    ].filter(Boolean).join(' ');
}

function Adorned({ leading, trailing, children }: {
    leading?: ReactNode; trailing?: ReactNode; children: ReactNode;
}): ReactNode {
    return (
        <div className="relative w-full">
            {leading && (
                <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-muted">
                    {leading}
                </span>
            )}
            {children}
            {trailing && <span className="absolute inset-y-0 right-0 flex items-center">{trailing}</span>}
        </div>
    );
}

/** The shared text input. See the file header for the contract. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(props, ref) {
    const { invalid, fieldSize, leading, trailing, mono, success, locked, className, id, readOnly,
        'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, 'aria-required': ariaRequired, ...rest } = props;
    const a11y = useFieldControlProps({
        id, invalid, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, 'aria-required': ariaRequired,
    });
    const input = (
        <input ref={ref} {...rest} {...a11y} readOnly={locked || readOnly}
            data-success={success && !a11y['aria-invalid'] ? 'true' : undefined}
            data-locked={locked ? 'true' : undefined}
            className={inputClass({ type: rest.type, fieldSize, leading, trailing, mono, locked, className })} />
    );
    if (!leading && !trailing) return input;
    return <Adorned leading={leading} trailing={trailing}>{input}</Adorned>;
});
