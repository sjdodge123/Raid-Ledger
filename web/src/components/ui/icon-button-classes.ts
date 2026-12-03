/**
 * IconButton classes (ROK-2344), split from `icon-button.tsx` so react-refresh
 * keeps the component file component-only. See `icon-button.tsx` for the contract.
 */
import { DISABLED, FOCUS_RING } from './form-classes';

export type IconButtonVariant =
    | 'ghost' | 'ghost-danger' | 'secondary' | 'primary' | 'destructive' | 'destructive-soft' | 'on-fill';
/** The VISUAL size — the hit area is 44×44 at every size. */
export type IconButtonSize = 'xs' | 'sm' | 'md';
/**
 * How the 44×44 hit area is made. `pad` (default): the `<button>` box itself is
 * at least 44×44 and the visual sits centred in it — the box takes layout room.
 * `overlay`: the `<button>` box is the visual size and a transparent `::before`
 * of at least 44×44, centred on it, takes the taps — nothing in the row moves.
 * Use `overlay` only where the square around the control covers no other control.
 */
export type IconButtonHitArea = 'pad' | 'overlay';

/**
 * A transparent `::before`, centred on its element and never smaller than
 * 44×44 (WCAG 2.5.5), that takes taps without taking layout room — the
 * `Switch` track's idiom. The element must not clip it (`overflow-hidden`).
 */
export const HIT_OVERLAY_44 =
    "relative before:absolute before:content-[''] before:left-1/2 before:top-1/2 "
    + 'before:-translate-x-1/2 before:-translate-y-1/2 before:h-[max(100%,44px)] before:w-[max(100%,44px)]';

/**
 * The same overlay on touch screens only (`pointer: coarse`) — for a dense
 * text chip (a roster name, a card badge) whose mouse target stays its own box.
 */
export const TOUCH_HIT_44 =
    "relative pointer-coarse:before:absolute pointer-coarse:before:content-[''] pointer-coarse:before:left-1/2 "
    + 'pointer-coarse:before:top-1/2 pointer-coarse:before:-translate-x-1/2 pointer-coarse:before:-translate-y-1/2 '
    + 'pointer-coarse:before:h-[max(100%,44px)] pointer-coarse:before:w-[max(100%,44px)]';

/**
 * Paint lives on the inner visual and reacts to the outer button through
 * `group-hover`, so a 24px chip still lights up when the 44px pad is hovered.
 * Mirrors `button-classes.ts`; `on-fill` is for a control sitting ON a solid
 * coloured banner (Discord join, connectivity warning): it inherits the
 * banner's label colour and tints with it.
 */
const VARIANT_CLS: Record<IconButtonVariant, string> = {
    ghost: 'text-muted group-hover:text-foreground group-hover:bg-overlay',
    'ghost-danger': 'text-muted group-hover:text-danger group-hover:bg-danger/10',
    secondary: 'bg-panel border border-edge text-foreground group-hover:bg-overlay',
    primary: 'bg-emerald-600 group-hover:bg-emerald-500 text-foreground',
    destructive: 'bg-red-600 group-hover:bg-red-500 text-foreground',
    'destructive-soft': 'bg-danger/10 text-danger border border-danger/30 group-hover:bg-danger/20',
    'on-fill': 'text-current group-hover:bg-current/20',
};

/** `xs` 24px (dense steppers), `sm` 32px (banners, list rows), `md` 44px (headers, toolbars). */
const VISUAL_SIZE_CLS: Record<IconButtonSize, string> = {
    xs: 'h-6 w-6 rounded',
    sm: 'h-8 w-8 rounded-md',
    md: 'h-11 w-11 rounded-lg',
};

/**
 * The hit area: transparent, centred, the focus ring and the disabled treatment.
 * The ring sits 2px off the box on a transparent offset, so it reads as a ring
 * around the whole target on any surface (banner fill included).
 */
const HIT_BASE =
    'group inline-flex shrink-0 items-center justify-center rounded-lg '
    + `${FOCUS_RING} focus-visible:ring-offset-2 focus-visible:ring-offset-transparent ${DISABLED}`;
const HIT_AREA_CLS: Record<IconButtonHitArea, string> = {
    pad: 'relative min-h-[44px] min-w-[44px]',
    overlay: HIT_OVERLAY_44,
};

export interface IconButtonClassInputs {
    variant?: IconButtonVariant | undefined;
    size?: IconButtonSize | undefined;
    hitArea?: IconButtonHitArea | undefined;
    className?: string | undefined;
}

/** The outer (hit-area) classes. */
export function iconButtonHitClass(p: IconButtonClassInputs): string {
    return [HIT_BASE, HIT_AREA_CLS[p.hitArea ?? 'pad'], p.className ?? ''].filter(Boolean).join(' ');
}

/** The inner (visual) classes. */
export function iconButtonVisualClass(p: IconButtonClassInputs): string {
    return [
        'inline-flex items-center justify-center transition-colors',
        VISUAL_SIZE_CLS[p.size ?? 'md'],
        VARIANT_CLS[p.variant ?? 'ghost'],
    ].join(' ');
}
