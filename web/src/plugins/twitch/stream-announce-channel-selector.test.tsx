/**
 * ROK-2415 (AC2) — the single "Stream Announcements Channel" dropdown the twitch
 * plugin renders on Admin → Discord → Channels through the
 * `admin-discord-channels:selectors` slot. Built on the shared `ChannelSelector`
 * with a `clearLabel`, so None is selectable and sends `{ channelId: null }`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { setAuthToken } from '../../hooks/use-auth';
import { toast } from '../../lib/toast';
import { StreamAnnounceChannelSelector } from './stream-announce-channel-selector';

vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const CHANNEL_URL = '*/plugins/twitch/admin/stream-announce-channel';
const LABEL = 'Stream Announcements Channel';
const NONE_LABEL = 'None — go-live posts are off';
const CHANNELS = [
    { id: '111111111111111111', name: 'go-live' },
    { id: '222222222222222222', name: 'general' },
];

/** Serves GET with `current` and records each PUT body; a PUT stores its value. */
function serveChannel(initial: string | null, bodies: unknown[]): void {
    let current = initial;
    server.use(
        http.get(CHANNEL_URL, () => HttpResponse.json({ channelId: current })),
        http.put(CHANNEL_URL, async ({ request }) => {
            const body = (await request.json()) as { channelId: string | null };
            bodies.push(body);
            current = body.channelId;
            return HttpResponse.json({ success: true, channelId: current });
        }),
    );
}

function select(): HTMLSelectElement {
    const el = screen.getByRole('combobox', { name: LABEL });
    if (!(el instanceof HTMLSelectElement)) throw new Error('Stream Announcements Channel is not a <select>');
    return el;
}

beforeEach(() => {
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    setAuthToken('test-admin-token');
});

describe('StreamAnnounceChannelSelector — rendering', () => {
    it('renders the labelled dropdown with a selectable None option and every text channel', async () => {
        serveChannel(null, []);
        renderWithProviders(<StreamAnnounceChannelSelector channels={CHANNELS} />);
        expect(await screen.findByRole('combobox', { name: LABEL })).toBeInTheDocument();
        const options = Array.from(select().options).map((o) => [o.value, o.textContent ?? '', o.disabled]);
        expect(options).toEqual([
            ['', NONE_LABEL, false],
            ['111111111111111111', '#go-live', false],
            ['222222222222222222', '#general', false],
        ]);
        expect(select()).toHaveValue('');
    });

    it('shows the saved channel once the server answers', async () => {
        serveChannel('222222222222222222', []);
        renderWithProviders(<StreamAnnounceChannelSelector channels={CHANNELS} />);
        await screen.findByRole('combobox', { name: LABEL });
        await waitFor(() => expect(select()).toHaveValue('222222222222222222'));
    });

    it('renders nothing when there are no text channels', () => {
        serveChannel(null, []);
        const { container } = renderWithProviders(<StreamAnnounceChannelSelector channels={[]} />);
        expect(screen.queryByRole('combobox', { name: LABEL })).not.toBeInTheDocument();
        expect(container).toBeEmptyDOMElement();
    });
});

describe('StreamAnnounceChannelSelector — saving', () => {
    it('choosing a channel PUTs { channelId } and toasts the update', async () => {
        const bodies: unknown[] = [];
        serveChannel(null, bodies);
        renderWithProviders(<StreamAnnounceChannelSelector channels={CHANNELS} />);
        await screen.findByRole('combobox', { name: LABEL });

        await userEvent.selectOptions(select(), '111111111111111111');
        await waitFor(() => expect(bodies).toEqual([{ channelId: '111111111111111111' }]));
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Stream announcements channel updated'));
    });

    it('choosing None PUTs { channelId: null } (never an empty string) and toasts that posts are off', async () => {
        const bodies: unknown[] = [];
        serveChannel('111111111111111111', bodies);
        renderWithProviders(<StreamAnnounceChannelSelector channels={CHANNELS} />);
        await screen.findByRole('combobox', { name: LABEL });
        await waitFor(() => expect(select()).toHaveValue('111111111111111111'));

        await userEvent.selectOptions(select(), '');
        await waitFor(() => expect(bodies).toEqual([{ channelId: null }]));
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Stream announcements turned off'));
    });

    it('a failed save toasts the error', async () => {
        server.use(
            http.get(CHANNEL_URL, () => HttpResponse.json({ channelId: null })),
            http.put(CHANNEL_URL, () => HttpResponse.json({ message: 'nope' }, { status: 500 })),
        );
        renderWithProviders(<StreamAnnounceChannelSelector channels={CHANNELS} />);
        await screen.findByRole('combobox', { name: LABEL });

        await userEvent.selectOptions(select(), '222222222222222222');
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to update stream announcements channel'));
    });
});
