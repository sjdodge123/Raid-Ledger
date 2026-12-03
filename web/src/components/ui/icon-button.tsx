/**
 * IconButton — the icon-only button (ROK-2344, UX audit T1; promoted from
 * `SheetTitleRow`'s ICON_BUTTON).
 *
 * - `aria-label` is REQUIRED by the type: an icon has no text, so the label is
 *   the only accessible name. There is no `iconOnly` switch to forget.
 * - The hit area is ALWAYS at least 44×44 (WCAG 2.5.5 / Apple HIG) — the outer
 *   `<button>` is a transparent pad. `size` sets only the VISUAL chip inside it
 *   (`xs` 24px, `sm` 32px, `md` 44px), so a dense control like the game-time
 *   stepper keeps its 24px look and still gets a full-size target.
 * - `hitArea="overlay"` keeps the button box at the visual size and makes the
 *   44×44 target a transparent `::before` instead, so a dense row (a chip, a
 *   banner) does not grow and needs no negative margin. Only where that square
 *   covers no neighbouring control.
 * - `ghost-danger` is the ghost paint with a `danger` hover — a list-row remove ×.
 * - Variants mirror `Button`'s (`ghost` default, `secondary`, `primary`,
 *   `destructive`, `destructive-soft`) plus `on-fill`, which inherits the
 *   label colour of a solid banner it sits on and tints with it.
 * - `type` defaults to "button"; the focus ring and disabled treatment are
 *   `Button`'s. Pass the icon as `children`, `aria-hidden` on the svg.
 * - Need a text label next to the icon? That is a `Button`, not this.
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import {
    iconButtonHitClass, iconButtonVisualClass, type IconButtonHitArea, type IconButtonSize, type IconButtonVariant,
} from './icon-button-classes';

export type { IconButtonHitArea, IconButtonSize, IconButtonVariant } from './icon-button-classes';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
    /** The accessible name — required, an icon alone has none. */
    'aria-label': string;
    variant?: IconButtonVariant | undefined;
    size?: IconButtonSize | undefined;
    /** `pad` (default) or `overlay` — see `IconButtonHitArea`. */
    hitArea?: IconButtonHitArea | undefined;
    children: ReactNode;
}

/** See the file header for the contract. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(props, ref) {
    const { variant, size, hitArea, className, type = 'button', children, ...rest } = props;
    return (
        <button ref={ref} type={type} className={iconButtonHitClass({ hitArea, className })} {...rest}>
            <span data-icon-button-visual aria-hidden className={iconButtonVisualClass({ variant, size })}>
                {children}
            </span>
        </button>
    );
});
