/**
 * ROK-2410 — channel icons in the profile header: server URLs as external
 * links, nothing for an empty list or a failed load, and no request at all
 * for a signed-out viewer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { buildStreamLink, STREAM_LINKS_USER_URL } from '../../test/mocks/stream-links-handlers';
import { StreamLinkIcons } from './stream-link-icons';

const auth = vi.hoisted(() => ({ isAuthenticated: true }));
vi.mock('../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../hooks/use-auth')>()),
    useAuth: () => ({ user: auth.isAuthenticated ? { id: 1 } : null, isAuthenticated: auth.isAuthenticated }),
}));

/** Serves `/users/:id` links and counts the requests. */
function serveUserLinks(reply: () => Response): { calls: number } {
    const seen = { calls: 0 };
    server.use(http.get(STREAM_LINKS_USER_URL, () => { seen.calls += 1; return reply(); }));
    return seen;
}

beforeEach(() => { auth.isAuthenticated = true; });

describe('StreamLinkIcons', () => {
    it('renders one external icon link per saved link, with the server URL and rel', async () => {
        const links = [buildStreamLink('kick', 'bramble'), buildStreamLink('twitch', 'bramble'), buildStreamLink('youtube', '@Bramble')];
        serveUserLinks(() => HttpResponse.json({ data: links }));
        renderWithProviders(<StreamLinkIcons userId={42} username="Bramble" />);
        const twitch = await screen.findByRole('link', { name: 'Bramble on Twitch (opens in a new tab)' });
        expect(twitch).toHaveAttribute('href', 'https://www.twitch.tv/bramble');
        const all = screen.getAllByRole('link');
        expect(all.map((a) => a.getAttribute('href'))).toEqual([
            'https://www.twitch.tv/bramble', 'https://www.youtube.com/@Bramble', 'https://kick.com/bramble',
        ]);
        for (const a of all) {
            expect(a).toHaveAttribute('target', '_blank');
            expect(a).toHaveAttribute('rel', 'noopener noreferrer');
        }
        expect(screen.getByRole('link', { name: 'Bramble on YouTube (opens in a new tab)' })).toBeInTheDocument();
    });

    it('renders nothing for a member with no links', async () => {
        const seen = serveUserLinks(() => HttpResponse.json({ data: [] }));
        const { container } = renderWithProviders(<StreamLinkIcons userId={42} username="Bramble" />);
        await waitFor(() => expect(seen.calls).toBe(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when the load fails', async () => {
        const seen = serveUserLinks(() => HttpResponse.json({ message: 'boom' }, { status: 500 }));
        const { container } = renderWithProviders(<StreamLinkIcons userId={42} username="Bramble" />);
        await waitFor(() => expect(seen.calls).toBe(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });

    it('a signed-out viewer makes no stream-links request and sees nothing', async () => {
        auth.isAuthenticated = false;
        const seen = serveUserLinks(() => HttpResponse.json({ data: [buildStreamLink('twitch', 'bramble')] }));
        const { container, queryClient } = renderWithProviders(<StreamLinkIcons userId={42} username="Bramble" />);
        await act(async () => {});
        expect(seen.calls).toBe(0);
        expect(queryClient.isFetching()).toBe(0);
        expect(container).toBeEmptyDOMElement();
    });

    it('the paint seam replaces one platform\'s resting paint (Phase D2 live tint)', async () => {
        serveUserLinks(() => HttpResponse.json({ data: [buildStreamLink('twitch', 'bramble')] }));
        renderWithProviders(<StreamLinkIcons userId={42} username="Bramble" platformPaint={{ twitch: 'seam-paint' }} />);
        const link = await screen.findByRole('link', { name: 'Bramble on Twitch (opens in a new tab)' });
        expect(link.querySelector('span')?.className).toContain('seam-paint');
        expect(link.querySelector('span')?.className).not.toContain('bg-panel');
    });
});
