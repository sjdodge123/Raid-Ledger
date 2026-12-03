/**
 * ROK-1175 — the forum's "⋯" action menu (§4.14): the §4.11 `ActionMenuList`
 * dropdown at ≥1024px, the same rows in a `BottomSheet` below. Choosing an
 * item closes the menu first. Renders nothing when the viewer has no action.
 * The shell is the shared `OverflowActionMenu` (ROK-2344).
 */
import type { JSX } from 'react';
import type { ActionMenuItem } from '../../ui/action-menu';
import { OverflowActionMenu } from '../../ui/overflow-action-menu';

export interface ForumActionMenuProps { label: string; items: ActionMenuItem[]; testId?: string }

/** The "⋯" trigger + its dropdown (desktop) or bottom sheet (phone). */
export function ForumActionMenu({ label, items, testId = 'forum-actions' }: ForumActionMenuProps): JSX.Element | null {
    return <OverflowActionMenu label={label} items={items} testId={testId} />;
}
