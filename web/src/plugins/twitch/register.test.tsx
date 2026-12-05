/**
 * ROK-2410 (spec OQ1) — the twitch plugin's Streaming card and profile channel
 * icons reach core through the profile stream-links host API and stay VISIBLE
 * while the plugin is INACTIVE; only the live badge slot is plugin-gated.
 * Uses the real `register.ts` wiring, rendered through the core host components.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { buildStreamLink, STREAM_LINKS_ME_URL, STREAM_LINKS_USER_URL } from '../../test/mocks/stream-links-handlers';
import { usePluginStore } from '../../stores/plugin-store';
import { getProfileStreamLinks } from '../profile-stream-links';
import { ProfileStreamLinkIconsSlot, ProfileStreamLinksCard } from '../profile-stream-links-slot';
import { PluginSlot } from '../plugin-slot';
import { StreamLinksCard } from './stream-links-card';
import { ProfileStreamLinkIcons } from './profile-stream-link-icons';
import './register';

vi.mock('../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../hooks/use-auth')>()),
    useAuth: () => ({ user: { id: 1 }, isAuthenticated: true }),
}));

beforeEach(() => {
    usePluginStore.setState({ activeSlugs: new Set<string>() });
});

describe('twitch register — profile stream links', () => {
    it('registers the real card and icon row with the profile stream-links host API', () => {
        const registration = getProfileStreamLinks();
        expect(registration?.pluginSlug).toBe(TWITCH_PLUGIN_ID);
        expect(registration?.parts.Card).toBe(StreamLinksCard);
        expect(registration?.parts.LinkIcons).toBe(ProfileStreamLinkIcons);
    });

    it('the Streaming card renders on Integrations while the twitch plugin is inactive', () => {
        server.use(http.get(STREAM_LINKS_ME_URL, () => HttpResponse.json({ data: [] })));
        const { container } = renderWithProviders(<ProfileStreamLinksCard />);
        // The card's section and heading render synchronously (even while loading).
        expect(container.querySelector('#streaming-links'), 'Streaming card is hidden while the twitch plugin is inactive').not.toBeNull();
        expect(screen.getByRole('heading', { name: 'Streaming' })).toBeInTheDocument();
    });

    it('the profile channel icons render while the twitch plugin is inactive', async () => {
        server.use(http.get(STREAM_LINKS_USER_URL, () => HttpResponse.json({ data: [buildStreamLink('twitch', 'bramble')] })));
        renderWithProviders(<ProfileStreamLinkIconsSlot userId={42} username="Bramble" />);
        const name = 'Bramble on Twitch (opens in a new tab)';
        await waitFor(() => expect(
            screen.queryByRole('link', { name }), 'profile channel icons are hidden while the twitch plugin is inactive',
        ).not.toBeNull());
        expect(screen.getByRole('link', { name })).toHaveAttribute('href', 'https://www.twitch.tv/bramble');
    });

    it('the live badge slot stays plugin-gated: nothing renders while the plugin is inactive', () => {
        renderWithProviders(
            <div data-testid="badge-host">
                <PluginSlot name="user:live-badge" context={{ userId: 42, username: 'Bramble', placement: 'profile' }} />
            </div>,
        );
        expect(screen.getByTestId('badge-host')).toBeEmptyDOMElement();
    });
});
