import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DESKTOP_MQ } from '../../lib/breakpoints';
import { AvatarSelectorModal } from './AvatarSelectorModal';

const defaultProps = {
        isOpen: true,
        onClose: vi.fn(),
        currentAvatarUrl: 'https://example.com/avatar1.png',
        avatarOptions: [
            { url: 'https://example.com/avatar1.png', label: 'Discord' },
            { url: 'https://example.com/avatar2.png', label: 'Thrall' },
            { url: 'https://example.com/avatar3.png', label: 'Jaina' },
        ],
        onSelect: vi.fn(),
    };
function avatarselectormodalGroup1() {
it('renders when isOpen is true', () => {
        render(<AvatarSelectorModal {...defaultProps} />);
        expect(screen.getByText('Choose Avatar')).toBeInTheDocument();
    });

it('does not render when isOpen is false', () => {
        render(<AvatarSelectorModal {...defaultProps} isOpen={false} />);
        // ROK-2344: below 1024px a closed BottomSheet stays mounted (inert, off-screen) — no dialog.
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

it('renders all avatar options', () => {
        render(<AvatarSelectorModal {...defaultProps} />);
        expect(screen.getByLabelText('Select avatar: Discord')).toBeInTheDocument();
        expect(screen.getByLabelText('Select avatar: Thrall')).toBeInTheDocument();
        expect(screen.getByLabelText('Select avatar: Jaina')).toBeInTheDocument();
    });

it('highlights the currently selected avatar', () => {
        render(<AvatarSelectorModal {...defaultProps} />);
        // ROK-2344: the shared overlays portal to document.body.
        const selected = document.body.querySelector('.avatar-selector-option--selected');
        expect(selected).toBeInTheDocument();
    });

}

function avatarselectormodalGroup2() {
it('calls onSelect when an avatar option is clicked', () => {
        const onSelect = vi.fn();
        render(<AvatarSelectorModal {...defaultProps} onSelect={onSelect} />);
        fireEvent.click(screen.getByLabelText('Select avatar: Thrall'));
        expect(onSelect).toHaveBeenCalledWith('https://example.com/avatar2.png');
    });

it('calls onClose when close button is clicked', () => {
        const onClose = vi.fn();
        render(<AvatarSelectorModal {...defaultProps} onClose={onClose} />);
        fireEvent.click(screen.getByLabelText('Close'));
        expect(onClose).toHaveBeenCalledOnce();
    });

it('calls onClose when Done button is clicked', () => {
        const onClose = vi.fn();
        render(<AvatarSelectorModal {...defaultProps} onClose={onClose} />);
        fireEvent.click(screen.getByText('Done'));
        expect(onClose).toHaveBeenCalledOnce();
    });

it('shows empty state when no avatar options', () => {
        render(<AvatarSelectorModal {...defaultProps} avatarOptions={[]} />);
        expect(screen.getByText('No avatar options available.')).toBeInTheDocument();
    });

}

// ROK-2344 (UX audit D2): Modal at >=1024px, BottomSheet below (§4.4).
const originalMatchMedia = window.matchMedia;
function asDesktop() {
    window.matchMedia = ((query: string) => ({
        matches: query === DESKTOP_MQ, media: query, onchange: null,
        addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
        dispatchEvent: () => false,
    })) as typeof window.matchMedia;
}

function Harness({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Change avatar</button>
            <AvatarSelectorModal {...defaultProps} isOpen={open} onClose={() => { onClose(); setOpen(false); }} />
        </>
    );
}

function sharedPrimitiveGroup() {
    afterEach(() => { window.matchMedia = originalMatchMedia; });

    it('desktop: a Modal dialog named "Choose Avatar"; Escape closes it and focus returns', async () => {
        asDesktop();
        const onClose = vi.fn();
        render(<Harness onClose={onClose} />);
        const opener = screen.getByRole('button', { name: 'Change avatar' });
        opener.focus();
        fireEvent.click(opener);
        expect(screen.getByRole('dialog', { name: 'Choose Avatar' })).toHaveAttribute('aria-modal', 'true');
        expect(screen.getByRole('button', { name: 'Close modal' })).toBeInTheDocument();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(opener));
    });

    it('phone: a BottomSheet dialog; Escape closes it', () => {
        const onClose = vi.fn();
        render(<Harness onClose={onClose} />);
        fireEvent.click(screen.getByRole('button', { name: 'Change avatar' }));
        expect(screen.getByTestId('bottom-sheet-footer')).toBeInTheDocument();
        expect(screen.getByRole('dialog', { name: 'Choose Avatar' })).toBeInTheDocument();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledOnce();
    });
}

describe('AvatarSelectorModal', () => {
    sharedPrimitiveGroup();
    avatarselectormodalGroup1();
    avatarselectormodalGroup2();
});
