/**
 * The "⋯" overflow menu (§4.11 / §4.14), lifted from `ForumActionMenu` (ROK-2344):
 * the `ActionMenuList` popover at ≥1024px (`DESKTOP_MQ`), dismissed by
 * `useMenuDismiss` (outside press) and a `useEscapeLayer` layer (Escape closes
 * only the menu, even inside a Modal, and puts focus back on the trigger), and the same
 * rows `placement="inline"` in a `BottomSheet` below. Choosing an item closes
 * the menu first. Renders nothing when there is no action.
 */
import { useCallback, useRef, useState, type JSX, type MouseEvent } from 'react';
import { EllipsisHorizontalIcon } from '@heroicons/react/24/outline';
import { Button } from './button';
import { BottomSheet } from './bottom-sheet';
import { ActionMenuList, type ActionMenuItem } from './action-menu';
import { useMenuDismiss } from './use-menu-dismiss';
import { useMediaQuery } from '../../hooks/use-media-query';
import { useEscapeLayer } from '../../hooks/use-escape-layer';
import { DESKTOP_MQ } from '../../lib/breakpoints';

function closingItems(items: ActionMenuItem[], close: () => void): ActionMenuItem[] {
    return items.map((it) => ({ ...it, onClick: () => { close(); it.onClick(); } }));
}

export interface OverflowActionMenuProps {
    /** Trigger name, menu name and the phone sheet's title. */
    label: string;
    items: ActionMenuItem[];
    testId?: string | undefined;
    variant?: 'ghost' | 'secondary';
    /** Trigger glyph (default: horizontal ellipsis). */
    icon?: JSX.Element;
    /** Stop clicks from reaching a clickable parent row (portalled sheet clicks bubble through React). */
    isolateClicks?: boolean;
}

const DEFAULT_ICON = <EllipsisHorizontalIcon className="h-4 w-4" aria-hidden="true" />;

/** The "⋯" trigger + its dropdown (desktop) or bottom sheet (phone). */
export function OverflowActionMenu({ label, items, testId, variant = 'ghost', icon = DEFAULT_ICON, isolateClicks = false }: OverflowActionMenuProps): JSX.Element | null {
    const desktop = useMediaQuery(DESKTOP_MQ);
    const [open, setOpen] = useState(false);
    const close = useCallback(() => setOpen(false), []);
    const rootRef = useMenuDismiss(open && desktop, close, { escape: false });
    const triggerRef = useRef<HTMLButtonElement>(null);
    useEscapeLayer(open && desktop, () => { close(); triggerRef.current?.focus(); });
    if (items.length === 0) return null;
    const rows = closingItems(items, close);
    const onClick = isolateClicks ? (e: MouseEvent) => e.stopPropagation() : undefined;
    return (
        <div ref={rootRef} className="relative" onClick={onClick}>
            <Button ref={triggerRef} variant={variant} size="sm" iconOnly aria-label={label} aria-haspopup={desktop ? 'menu' : 'dialog'}
                aria-expanded={open} data-testid={testId} onClick={() => setOpen((v) => !v)}>
                {icon}
            </Button>
            {desktop
                ? open && <ActionMenuList items={rows} label={label} />
                : <BottomSheet isOpen={open} onClose={close} title={label}><ActionMenuList items={rows} placement="inline" label={label} /></BottomSheet>}
        </div>
    );
}
