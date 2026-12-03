/**
 * IconButton classes (ROK-2344), split from `icon-button.tsx` so react-refresh
 * keeps the component file component-only. See `icon-button.tsx` for the contract.
 */
import { DISABLED, FOCUS_RING } from './form-classes';

export type IconButtonVariant =
    | 'ghost' | 'secondary' | 'primary' | 'destructive' | 'destructive-soft' | 'on-fill';
/** The VISUAL size — the hit area is 44×44 at every size. */
export type IconButtonSize = 'xs' | 'sm' | 'md';

/**
 * Paint lives on the inner visual and reacts to the outer button through
 * `group-hover`, so a 24px chip still lights up when the 44px pad is hovered.
 * Mirrors `button-classes.ts`; `on-fill` is for a control sitting ON a solid
 * coloured banner (Discord join, connectivity warning): it inherits the
 * banner's label colour and tints with it.
 */
const VARIANT_CLS: Record<IconButtonVariant, string> = {
    ghost: 'text-muted group-hover:text-foreground group-hover:bg-overlay',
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

/** The 44px hit area: transparent, centred, the focus ring and the disabled treatment. */
const HIT_CLS =
    'group relative inline-flex shrink-0 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg '
    + `${FOCUS_RING} ${DISABLED}`;

export interface IconButtonClassInputs {
    variant?: IconButtonVariant | undefined;
    size?: IconButtonSize | undefined;
    className?: string | undefined;
}

/** The outer (hit-area) classes. */
export function iconButtonHitClass(p: IconButtonClassInputs): string {
    return [HIT_CLS, p.className ?? ''].filter(Boolean).join(' ');
}

/** The inner (visual) classes. */
export function iconButtonVisualClass(p: IconButtonClassInputs): string {
    return [
        'inline-flex items-center justify-center transition-colors',
        VISUAL_SIZE_CLS[p.size ?? 'md'],
        VARIANT_CLS[p.variant ?? 'ghost'],
    ].join(' ');
}
