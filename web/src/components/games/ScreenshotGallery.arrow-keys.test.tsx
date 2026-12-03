/**
 * ROK-2344 (Codex P2): ←/→ walk the lightbox from the dialog's REAL initial
 * focus (the header ×, outside the stage), on both the desktop Modal and the
 * phone BottomSheet — not only once the user tabs into Prev / Next.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const media = vi.hoisted(() => ({ desktop: true }));
vi.mock('../../hooks/use-media-query', () => ({ useMediaQuery: () => media.desktop }));

import { ScreenshotGallery } from './ScreenshotGallery';

/** jsdom reports offsetParent null for everything, so the focus trap would find nothing to focus; lay it out. */
const originalOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get(this: HTMLElement) { return this.parentNode; } });
});
afterEach(() => {
    if (originalOffsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', originalOffsetParent);
    else Reflect.deleteProperty(HTMLElement.prototype, 'offsetParent');
});

const screenshots = ['https://example.com/ss1.jpg', 'https://example.com/ss2.jpg', 'https://example.com/ss3.jpg'];

describe.each([['desktop Modal', true], ['phone BottomSheet', false]])('ScreenshotGallery arrows — %s', (_name, desktop) => {
    it('ArrowRight / ArrowLeft from the initial focus walk the set', async () => {
        media.desktop = desktop;
        const user = userEvent.setup();
        render(<ScreenshotGallery screenshots={screenshots} gameName="Test Game" />);
        await user.click(screen.getByAltText('Test Game screenshot 1'));
        const dialog = screen.getByRole('dialog', { name: 'Test Game screenshots' });
        const viewer = screen.getByTestId('screenshot-viewer');
        await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
        expect(viewer.contains(document.activeElement)).toBe(false);
        await user.keyboard('{ArrowRight}');
        expect(viewer.querySelector('img')).toHaveAttribute('alt', 'Test Game screenshot 2');
        expect(dialog).toHaveTextContent('2 / 3');
        await user.keyboard('{ArrowLeft}');
        expect(dialog).toHaveTextContent('1 / 3');
    });
});
