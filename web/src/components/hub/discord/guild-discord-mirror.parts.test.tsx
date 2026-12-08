/** ROK-2429 — the mirror footer's "Open in Discord" link takes only an http(s) server URL as its href. */
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render-helpers';
import { MirrorFooter } from './guild-discord-mirror.parts';

describe('MirrorFooter — server URL scheme', () => {
    it('links an https channel URL', () => {
        const url = 'https://discord.com/channels/800000000000000001/900000000000000001';
        renderWithProviders(<MirrorFooter url={url} />);
        expect(screen.getByTestId('guild-discord-open')).toHaveAttribute('href', url);
    });

    it('renders no link (no href) for a javascript: URL, but keeps the read-only note', () => {
        const { container } = renderWithProviders(<MirrorFooter url="javascript:alert(document.cookie)" />);
        expect(screen.queryByTestId('guild-discord-open')).toBeNull();
        expect(container.querySelector('a[href]')).toBeNull();
        expect(screen.getByText(/Read-only/)).toBeInTheDocument();
    });
});
