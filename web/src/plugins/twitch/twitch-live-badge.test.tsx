/**
 * ROK-2410 — the `user:live-badge` slot and its placements: a badge link only
 * for a live member, nothing when live tracking is off, nothing (and no
 * request) for a signed-out viewer or with the plugin off, one request shared
 * by every badge, PlayerCard only with `showLive`, no nested `<a>` in the
 * Players cards, and the profile's Twitch icon tint while live.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { TWITCH_PLUGIN_ID, type TwitchLiveResponse, type UserPreviewDto, type RosterAssignmentResponse } from '@raid-ledger/contract';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { buildStreamLink, STREAM_LINKS_USER_URL } from '../../test/mocks/stream-links-handlers';
import { usePluginStore } from '../../stores/plugin-store';
import { PluginSlot } from '../plugin-slot';
import { PlayerCard } from '../../components/events/player-card';
import { DesktopPlayerCard } from '../../components/players/desktop-player-card';
import { MobilePlayerCard } from '../../components/players/mobile-player-card';
import { ProfileStreamLinkIcons } from './profile-stream-link-icons';
import { TWITCH_LIVE_REFETCH_MS } from './use-twitch-live';
import './register';

const auth = vi.hoisted(() => ({ isAuthenticated: true }));
vi.mock('../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../hooks/use-auth')>()),
    useAuth: () => ({ user: auth.isAuthenticated ? { id: 1 } : null, isAuthenticated: auth.isAuthenticated }),
}));

const LIVE_URL = '*/plugins/twitch/live';
const STREAM = 'https://www.twitch.tv/bramble';
const BADGE = 'Bramble is live on Twitch. Watch (opens in a new tab)';
const BRAMBLE_LIVE: TwitchLiveResponse = { enabled: true, data: [{ userId: 42, url: STREAM }] };

/** Serves the live route and counts the requests. */
function serveLive(body: TwitchLiveResponse): { calls: number } {
    const seen = { calls: 0 };
    server.use(http.get(LIVE_URL, () => { seen.calls += 1; return HttpResponse.json(body); }));
    return seen;
}

function slot(userId: number, username = 'Bramble') {
    return <PluginSlot name="user:live-badge" context={{ userId, username, placement: 'profile' }} />;
}

/** Let the query settle so a "nothing rendered" assertion is not vacuous. */
async function settled(seen: { calls: number }, calls = 1): Promise<void> {
    await waitFor(() => expect(seen.calls).toBe(calls));
    await act(async () => {});
}

const initialSlugs = usePluginStore.getState().activeSlugs;
beforeEach(() => {
    auth.isAuthenticated = true;
    usePluginStore.setState({ activeSlugs: new Set([...initialSlugs, TWITCH_PLUGIN_ID]) });
});
afterEach(() => usePluginStore.setState({ activeSlugs: initialSlugs }));

describe('user:live-badge slot', () => {
    it('renders the LIVE badge as a new-tab link to the stream for a live member', async () => {
        serveLive(BRAMBLE_LIVE);
        renderWithProviders(slot(42));
        const badge = await screen.findByRole('link', { name: BADGE });
        expect(badge).toHaveAttribute('href', STREAM);
        expect(badge).toHaveAttribute('target', '_blank');
        expect(badge).toHaveAttribute('rel', 'noopener noreferrer');
        expect(badge).toHaveTextContent('LIVE');
    });

    it('renders nothing for a member who is not in the live set', async () => {
        const seen = serveLive(BRAMBLE_LIVE);
        const { container } = renderWithProviders(slot(7, 'Corvane'));
        await settled(seen);
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when live tracking is off (enabled:false), even if the data lists the member', async () => {
        const seen = serveLive({ enabled: false, data: [{ userId: 42, url: STREAM }] });
        const { container } = renderWithProviders(slot(42));
        await settled(seen);
        expect(container).toBeEmptyDOMElement();
    });

    it('a signed-out viewer makes no live request and sees nothing', async () => {
        auth.isAuthenticated = false;
        const seen = serveLive(BRAMBLE_LIVE);
        const { container, queryClient } = renderWithProviders(slot(42));
        await act(async () => {});
        expect(seen.calls).toBe(0);
        expect(queryClient.isFetching()).toBe(0);
        expect(container).toBeEmptyDOMElement();
    });

    it('with the twitch plugin off it renders nothing and makes no request', async () => {
        usePluginStore.setState({ activeSlugs: initialSlugs });
        const seen = serveLive(BRAMBLE_LIVE);
        const { container } = renderWithProviders(slot(42));
        await act(async () => {});
        expect(seen.calls).toBe(0);
        expect(container).toBeEmptyDOMElement();
    });

    it('every badge on the page shares ONE live request', async () => {
        const seen = serveLive({ enabled: true, data: [{ userId: 42, url: STREAM }, { userId: 43, url: 'https://www.twitch.tv/dunmoor' }] });
        renderWithProviders(<>{slot(42)}{slot(43, 'Dunmoor')}{slot(44, 'Ashvale')}</>);
        await screen.findByRole('link', { name: BADGE });
        expect(screen.getByRole('link', { name: 'Dunmoor is live on Twitch. Watch (opens in a new tab)' })).toBeInTheDocument();
        await settled(seen);
        expect(screen.getAllByRole('link')).toHaveLength(2);
    });
});

describe('user:live-badge slot — refetch', () => {
    it('the badge goes away at the next interval refetch once the member is no longer live', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            const seen = { calls: 0, body: BRAMBLE_LIVE };
            server.use(http.get(LIVE_URL, () => { seen.calls += 1; return HttpResponse.json(seen.body); }));
            renderWithProviders(slot(42));
            await screen.findByRole('link', { name: BADGE });
            seen.body = { enabled: true, data: [] };

            await act(async () => { await vi.advanceTimersByTimeAsync(TWITCH_LIVE_REFETCH_MS - 1_000); });
            expect(seen.calls, 'no refetch before the interval').toBe(1);
            expect(screen.getByRole('link', { name: BADGE })).toBeInTheDocument();

            await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
            await waitFor(() => expect(seen.calls, 'the interval refetched the live set').toBe(2));
            await waitFor(() => expect(screen.queryByRole('link', { name: BADGE }), 'badge gone after the refetch').not.toBeInTheDocument());
        } finally {
            vi.useRealTimers();
        }
    });

    it('a failed interval refetch (500) clears the badge instead of keeping the last live set', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            const seen = { calls: 0, fail: false };
            server.use(http.get(LIVE_URL, () => {
                seen.calls += 1;
                return seen.fail ? HttpResponse.json({ message: 'boom' }, { status: 500 }) : HttpResponse.json(BRAMBLE_LIVE);
            }));
            renderWithProviders(slot(42));
            await screen.findByRole('link', { name: BADGE });
            seen.fail = true;

            await act(async () => { await vi.advanceTimersByTimeAsync(TWITCH_LIVE_REFETCH_MS); });
            await waitFor(() => expect(seen.calls, 'the interval refetch hit the failing route').toBe(2));
            await waitFor(() => expect(screen.queryByRole('link', { name: BADGE }), 'badge still shown from the cached live set after a failed refetch').not.toBeInTheDocument());
        } finally {
            vi.useRealTimers();
        }
    });
});

function rosterPlayer(): RosterAssignmentResponse {
    return {
        id: 1, signupId: 1, userId: 42, discordId: '123', username: 'Bramble', avatar: null, customAvatarUrl: null,
        slot: null, position: 1, isOverride: false, character: null, preferredRoles: null,
    };
}

describe('PlayerCard — LIVE badge only with showLive', () => {
    it('with showLive the roster row shows the badge link beside the name link', async () => {
        serveLive(BRAMBLE_LIVE);
        renderWithProviders(<PlayerCard player={rosterPlayer()} size="compact" showLive />);
        expect(await screen.findByRole('link', { name: BADGE })).toHaveAttribute('href', STREAM);
        expect(screen.getByRole('link', { name: 'Bramble' })).toHaveAttribute('href', '/users/42');
    });

    it('without showLive there is no badge and no live request', async () => {
        const seen = serveLive(BRAMBLE_LIVE);
        renderWithProviders(<PlayerCard player={rosterPlayer()} size="compact" />);
        await act(async () => {});
        expect(seen.calls).toBe(0);
        expect(screen.queryByRole('link', { name: BADGE })).not.toBeInTheDocument();
    });
});

const PREVIEW: UserPreviewDto = { id: 42, username: 'Bramble', avatar: null, steamLinked: false };

describe.each([
    ['desktop', 'desktop-player-card', () => <DesktopPlayerCard player={PREVIEW} />],
    ['mobile', 'mobile-player-card', () => <MobilePlayerCard player={PREVIEW} />],
] as const)('Players card (%s) — badge link is a sibling, never nested', (_label, testId, card) => {
    it('the card holds the profile link and the badge link, with no <a> inside another', async () => {
        serveLive(BRAMBLE_LIVE);
        renderWithProviders(card());
        const badge = await screen.findByRole('link', { name: BADGE });
        const frame = screen.getByTestId(testId);
        expect(frame.querySelectorAll('a a'), 'an <a> nested inside another <a>').toHaveLength(0);
        expect(badge.parentElement?.closest('a')).toBeNull();
        expect(frame.tagName).toBe('DIV');
        const profile = screen.getByRole('link', { name: 'Bramble' });
        expect(profile).toHaveAttribute('href', '/users/42');
        expect(profile.querySelector('a')).toBeNull();
    });
});

describe('ProfileStreamLinkIcons — the Twitch icon while live', () => {
    beforeEach(() => {
        server.use(http.get(STREAM_LINKS_USER_URL, () => HttpResponse.json({ data: [buildStreamLink('twitch', 'bramble'), buildStreamLink('kick', 'bramble')] })));
    });

    it('takes the live tint and says "live now" while the member is live', async () => {
        serveLive(BRAMBLE_LIVE);
        renderWithProviders(<ProfileStreamLinkIcons userId={42} username="Bramble" />);
        const twitch = await screen.findByRole('link', { name: 'Bramble on Twitch, live now (opens in a new tab)' });
        expect(twitch.querySelector('span')?.className).toContain('text-fuchsia-400');
        expect(screen.getByRole('link', { name: 'Bramble on Kick (opens in a new tab)' }).querySelector('span')?.className).toContain('text-muted');
    });

    it('keeps the resting look and name while the member is not live', async () => {
        const seen = serveLive({ enabled: true, data: [] });
        renderWithProviders(<ProfileStreamLinkIcons userId={42} username="Bramble" />);
        const twitch = await screen.findByRole('link', { name: 'Bramble on Twitch (opens in a new tab)' });
        await settled(seen);
        expect(twitch.querySelector('span')?.className).not.toContain('text-fuchsia-400');
    });

    it('the live tint and "live now" name go away when the plugin is switched off after a live response (no remount)', async () => {
        const seen = serveLive(BRAMBLE_LIVE);
        renderWithProviders(<ProfileStreamLinkIcons userId={42} username="Bramble" />);
        const live = await screen.findByRole('link', { name: 'Bramble on Twitch, live now (opens in a new tab)' });
        expect(live.querySelector('span')?.className).toContain('text-fuchsia-400');

        act(() => usePluginStore.setState({ activeSlugs: initialSlugs }));

        await waitFor(() => expect(screen.queryByRole('link', { name: /live now/ }), 'cached "live now" name kept after the plugin went off').not.toBeInTheDocument());
        const twitch = screen.getByRole('link', { name: 'Bramble on Twitch (opens in a new tab)' });
        expect(twitch.querySelector('span')?.className, 'cached live tint kept after the plugin went off').not.toContain('text-fuchsia-400');
        expect(seen.calls, 'no further live request once the plugin is off').toBe(1);
    });

    it('with the twitch plugin off a live member\'s Twitch icon keeps the resting look and name, and no live request is made', async () => {
        usePluginStore.setState({ activeSlugs: initialSlugs });
        const seen = serveLive(BRAMBLE_LIVE);
        const { queryClient } = renderWithProviders(<ProfileStreamLinkIcons userId={42} username="Bramble" />);
        await screen.findByRole('link', { name: 'Bramble on Kick (opens in a new tab)' });
        await waitFor(() => expect(queryClient.isFetching()).toBe(0));
        await act(async () => {});
        expect(seen.calls, 'no live request while the plugin is off').toBe(0);
        const twitch = screen.getByRole('link', { name: 'Bramble on Twitch (opens in a new tab)' });
        expect(twitch.querySelector('span')?.className, 'no live tint while the plugin is off').not.toContain('text-fuchsia-400');
        expect(screen.queryByRole('link', { name: /live now/ }), 'no "live now" name while the plugin is off').not.toBeInTheDocument();
    });
});
