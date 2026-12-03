import type { JSX } from 'react';
import { ChevronLeftIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { IconButton } from '../../components/ui/icon-button';

/**
 * The compact title row the phone scheduling sheets draw INSIDE `BottomSheet`
 * (ROK-1579 for the game-time check, ROK-1580 for "Find a better time").
 *
 * `BottomSheet`'s house header is `text-lg` with its own padding; these two
 * sheets are full-height (`95vh`) and give their body a definite height, so
 * they trade that header for this shorter row — one recipe, so the two drawers
 * the operator approved as "the same drawer chrome" really are. The negative
 * margins cancel the sheet's content padding so the row spans edge to edge.
 * The caller passes `ariaLabel` (not `title`) to `BottomSheet`, or it would
 * draw both.
 *
 * ROK-1585: a body can swap the row to "‹ <title>" through `useSheetHeader`
 * (`sheet-header-context.ts`); the sheet passes `onBack` and the row grows the
 * leading back button.
 */
export interface SheetTitleRowProps {
    title: string;
    onClose: () => void;
    testId?: string;
    /** When set, a 44px leading "‹" back button sits before the title (ROK-1585). */
    onBack?: (() => void) | undefined;
    backLabel?: string | undefined;
    backTestId?: string | undefined;
}

export function SheetTitleRow({
    title, onClose, testId = 'sheet-title-row', onBack, backLabel = 'Back', backTestId = 'sheet-back',
}: SheetTitleRowProps): JSX.Element {
    return (
        <div
            data-testid={testId}
            className="-mx-4 -mt-4 mb-1 flex items-center justify-between gap-2 border-b border-edge px-4 py-1"
        >
            <div className="flex min-w-0 items-center gap-1">
                {onBack && (
                    <IconButton data-testid={backTestId} aria-label={backLabel} onClick={onBack} className="-ml-2">
                        <ChevronLeftIcon className="h-5 w-5" />
                    </IconButton>
                )}
                <h2 className="truncate text-sm font-medium text-foreground">{title}</h2>
            </div>
            <IconButton aria-label="Close sheet" onClick={onClose} className="-mr-2">
                <XMarkIcon className="h-5 w-5" />
            </IconButton>
        </div>
    );
}
