/**
 * ROK-2344 — the shared "⋯" overflow menu: §4.11 popover at ≥1024px, the same
 * rows in a BottomSheet below; Escape closes and focus goes back to the trigger.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const media = vi.hoisted(() => ({ desktop: true }));
vi.mock('../../hooks/use-media-query', () => ({ useMediaQuery: () => media.desktop }));

import { OverflowActionMenu } from './overflow-action-menu';
import { Modal } from './modal';

const onEdit = vi.fn();
const items = [
    { key: 'edit', icon: <span />, label: 'Edit', onClick: onEdit },
    { key: 'remove', icon: <span />, label: 'Remove', destructive: true, onClick: vi.fn() },
];

beforeEach(() => { vi.clearAllMocks(); });

describe('OverflowActionMenu — desktop popover', () => {
    beforeEach(() => { media.desktop = true; });

    it('opens a role menu named by the label, with menuitem rows', async () => {
        const user = userEvent.setup();
        render(<OverflowActionMenu label="Row actions" items={items} />);
        const trigger = screen.getByRole('button', { name: 'Row actions' });
        expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
        await user.click(trigger);
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        const menu = screen.getByRole('menu', { name: 'Row actions' });
        expect(menu).toBeInTheDocument();
        expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Edit', 'Remove']);
    });

    it('Escape closes the menu and returns focus to the trigger', async () => {
        const user = userEvent.setup();
        render(<OverflowActionMenu label="Row actions" items={items} />);
        const trigger = screen.getByRole('button', { name: 'Row actions' });
        await user.click(trigger);
        screen.getByRole('menuitem', { name: 'Edit' }).focus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });

    it('an outside mousedown closes it; choosing an item closes it and runs the action', async () => {
        const user = userEvent.setup();
        render(<><p>outside</p><OverflowActionMenu label="Row actions" items={items} /></>);
        await user.click(screen.getByRole('button', { name: 'Row actions' }));
        fireEvent.mouseDown(screen.getByText('outside'));
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Row actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
        expect(onEdit).toHaveBeenCalledOnce();
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('isolateClicks keeps trigger and item clicks from reaching a clickable parent', async () => {
        const user = userEvent.setup();
        const parentClick = vi.fn();
        render(<div onClick={parentClick}><OverflowActionMenu label="Row actions" items={items} isolateClicks /></div>);
        await user.click(screen.getByRole('button', { name: 'Row actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
        expect(parentClick).not.toHaveBeenCalled();
    });

    it('renders nothing without items', () => {
        const { container } = render(<OverflowActionMenu label="Row actions" items={[]} />);
        expect(container).toBeEmptyDOMElement();
    });
});

describe('OverflowActionMenu — inside a Modal (desktop)', () => {
    beforeEach(() => { media.desktop = true; });

    it('one Escape closes only the menu; the Modal stays open', async () => {
        const user = userEvent.setup();
        const onModalClose = vi.fn();
        render(<Modal isOpen onClose={onModalClose} title="Host"><OverflowActionMenu label="Row actions" items={items} /></Modal>);
        await user.click(screen.getByRole('button', { name: 'Row actions' }));
        expect(screen.getByRole('menu', { name: 'Row actions' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(onModalClose).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'Host' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(onModalClose).toHaveBeenCalledTimes(1);
    });
});

describe('OverflowActionMenu — phone sheet', () => {
    beforeEach(() => { media.desktop = false; });

    it('opens a dialog holding the inline menu; Escape closes it and focus returns to the trigger', async () => {
        const user = userEvent.setup();
        render(<OverflowActionMenu label="Row actions" items={items} />);
        const trigger = screen.getByRole('button', { name: 'Row actions' });
        expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        await user.click(trigger);
        const dialog = screen.getByRole('dialog', { name: 'Row actions' });
        expect(dialog).toContainElement(screen.getByRole('menu', { name: 'Row actions' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => expect(trigger).toHaveFocus());
    });
});
