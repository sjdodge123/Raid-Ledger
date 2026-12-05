/**
 * ROK-2412 — the go-live announcement opt-in under the Twitch row (spec "Web
 * opt-in states", ruling on open question 8), rendered through the real
 * Streaming card so the mount point is covered too.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { TWITCH_PLUGIN_ID, type StreamLinkDto } from '@raid-ledger/contract';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import {
    buildStreamLink, buildVerifiedTwitchLink, STREAM_LINKS_ME_URL, twitchAnnounceErrorHandler,
    twitchAnnounceHandler, twitchAvailabilityHandler,
} from '../../test/mocks/stream-links-handlers';
import { toast } from '../../lib/toast';
import { usePluginStore } from '../../stores/plugin-store';
import { StreamLinksCard } from './stream-links-card';
import { TWITCH_ANNOUNCE_DESCRIPTION, TWITCH_ANNOUNCE_LABEL } from './twitch-announce-opt-in';
import { TWITCH_HINT_SAVED } from './twitch-verify-control';

/** Any line that talks about being announced — the row must carry at most one. */
const ANNOUNCE_WORDING = /announced/i;

vi.mock('../../hooks/use-auth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../hooks/use-auth')>()),
    useAuth: () => ({ user: { id: 7, username: 'Bramble' }, isAuthenticated: true }),
}));
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const initialSlugs = usePluginStore.getState().activeSlugs;
const setPluginActive = (on: boolean): void => usePluginStore.setState({
    activeSlugs: on ? new Set([...initialSlugs, TWITCH_PLUGIN_ID]) : new Set([...initialSlugs].filter((s) => s !== TWITCH_PLUGIN_ID)),
});

let links: StreamLinkDto[] = [];
function serveLinks(next: StreamLinkDto[]): void {
    links = next;
    server.use(http.get(STREAM_LINKS_ME_URL, () => HttpResponse.json({ data: links })));
}

const verified = (announceOptIn: boolean): StreamLinkDto => ({ ...buildVerifiedTwitchLink('brambleshot'), announceOptIn });

function renderCard() {
    renderWithProviders(<StreamLinksCard />);
    return within(document.getElementById('streaming-links') ?? document.body);
}

beforeEach(() => {
    vi.mocked(toast.error).mockClear();
    setPluginActive(true);
    server.use(twitchAvailabilityHandler(true));
});
afterEach(() => usePluginStore.setState({ activeSlugs: initialSlugs }));

describe('TwitchAnnounceOptIn — what shows', () => {
    it('no Twitch link → no switch and no hint', async () => {
        serveLinks([buildStreamLink('youtube', 'bramble')]);
        const card = renderCard();
        expect(await card.findByLabelText('YouTube', { exact: true })).toHaveValue('bramble');
        expect(card.queryByRole('switch')).not.toBeInTheDocument();
        expect(card.queryByText(ANNOUNCE_WORDING)).not.toBeInTheDocument();
    });

    it('typed (unverified) link → no switch and exactly one hint line, which names the announcement', async () => {
        serveLinks([buildStreamLink('twitch', 'brambleshot')]);
        const card = renderCard();
        expect(await card.findByText(TWITCH_HINT_SAVED)).toBeVisible();
        expect(TWITCH_HINT_SAVED).toBe(
            'Not verified. Verify to prove the channel is yours and to be announced in Discord when you go live.',
        );
        expect(card.getAllByText(ANNOUNCE_WORDING)).toHaveLength(1);
        expect(card.queryByTestId('twitch-announce-hint')).not.toBeInTheDocument();
        expect(card.queryByRole('switch')).not.toBeInTheDocument();
    });

    it('typed link where verification is not offered → no hint (never a dead end)', async () => {
        const calls = { count: 0 };
        server.use(twitchAvailabilityHandler(false, calls));
        serveLinks([buildStreamLink('twitch', 'brambleshot')]);
        const card = renderCard();
        expect(await card.findByLabelText('Twitch', { exact: true })).toHaveValue('brambleshot');
        await waitFor(() => expect(calls.count).toBe(1));
        expect(card.queryByText(ANNOUNCE_WORDING)).not.toBeInTheDocument();
    });

    it('verified + plugin inactive → no switch', async () => {
        setPluginActive(false);
        serveLinks([verified(true)]);
        const card = renderCard();
        expect(await card.findByTestId('twitch-verified')).toBeVisible();
        expect(card.queryByRole('switch')).not.toBeInTheDocument();
    });

    it('verified, opted out (default) → switch off, named by its label and described', async () => {
        serveLinks([verified(false)]);
        const card = renderCard();
        const sw = await card.findByRole('switch', { name: TWITCH_ANNOUNCE_LABEL });
        expect(sw).toHaveAttribute('aria-checked', 'false');
        expect(sw).toHaveAccessibleDescription(TWITCH_ANNOUNCE_DESCRIPTION);
        expect(card.queryByText(ANNOUNCE_WORDING)).not.toBeInTheDocument();
    });

    it('verified, opted in → switch on', async () => {
        serveLinks([verified(true)]);
        const card = renderCard();
        expect(await card.findByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toHaveAttribute('aria-checked', 'true');
    });
});

describe('TwitchAnnounceOptIn — saving', () => {
    it('turning it on PUTs { announceOptIn: true }, disables the switch until the answer, then shows on', async () => {
        serveLinks([verified(false)]);
        const bodies: unknown[] = [];
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        server.use(twitchAnnounceHandler('brambleshot', bodies, gate));
        const card = renderCard();
        const sw = await card.findByRole('switch', { name: TWITCH_ANNOUNCE_LABEL });

        await userEvent.click(sw);
        await waitFor(() => expect(bodies).toEqual([{ announceOptIn: true }]));
        expect(card.getByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toBeDisabled();
        expect(card.getByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toHaveAttribute('aria-checked', 'true');

        links = [verified(true)];
        release();
        await waitFor(() => expect(card.getByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toBeEnabled());
        expect(card.getByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toHaveAttribute('aria-checked', 'true');
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('turning it off PUTs { announceOptIn: false }', async () => {
        serveLinks([verified(true)]);
        const bodies: unknown[] = [];
        server.use(twitchAnnounceHandler('brambleshot', bodies));
        const card = renderCard();
        await userEvent.click(await card.findByRole('switch', { name: TWITCH_ANNOUNCE_LABEL }));
        await waitFor(() => expect(bodies).toEqual([{ announceOptIn: false }]));
    });

    it('a failed save reverts the switch and toasts the server message', async () => {
        serveLinks([verified(false)]);
        server.use(twitchAnnounceErrorHandler(409, 'Verify your Twitch account first.'));
        const card = renderCard();
        await userEvent.click(await card.findByRole('switch', { name: TWITCH_ANNOUNCE_LABEL }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Verify your Twitch account first.'));
        await waitFor(() => expect(card.getByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toBeEnabled());
        expect(card.getByRole('switch', { name: TWITCH_ANNOUNCE_LABEL })).toHaveAttribute('aria-checked', 'false');
    });
});
