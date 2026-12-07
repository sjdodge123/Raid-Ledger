/**
 * ROK-2415 (AC2) — Admin → Discord → Channels shows exactly one "Stream
 * Announcements Channel" dropdown when the twitch plugin is active and the bot is
 * connected. The dropdown is the twitch plugin's, rendered through the
 * `admin-discord-channels:selectors` slot (real `register.ts` wiring), so it is
 * absent while the plugin is inactive or the bot is offline.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { server } from '../../test/mocks/server';
import { renderWithProviders } from '../../test/render-helpers';
import { setAuthToken } from '../../hooks/use-auth';
import { usePluginStore } from '../../stores/plugin-store';
import { useChannelBindings } from '../../hooks/use-channel-bindings';
import { DiscordChannelsPage } from './discord-channels-page';
import '../../plugins/twitch/register';

const LABEL = 'Stream Announcements Channel';
const TEXT_CHANNELS = [{ id: '111111111111111111', name: 'go-live' }];

const bot = { connected: true };

vi.mock('../../hooks/use-channel-bindings', () => ({ useChannelBindings: vi.fn() }));
vi.mock('../../hooks/use-game-search', () => ({
    useGameSearch: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('../../hooks/use-admin-settings', () => {
    const idle = { mutateAsync: vi.fn(), isPending: false };
    return {
        useAdminSettings: () => ({
            discordBotStatus: { data: { connected: bot.connected } },
            discordChannels: { data: [{ id: '111111111111111111', name: 'go-live' }] },
            discordVoiceChannels: { data: [{ id: '333333333333333333', name: 'Raid Voice' }] },
            discordDefaultChannel: { data: { channelId: null } },
            discordDefaultVoiceChannel: { data: { channelId: null } },
            discordLineupChannel: { data: { channelId: null } },
            setDiscordChannel: idle,
            setDiscordVoiceChannel: idle,
            setDiscordLineupChannel: idle,
        }),
    };
});

const initialSlugs = usePluginStore.getState().activeSlugs;

function activate(twitch: boolean): void {
    const slugs = new Set([...initialSlugs, 'discord']);
    if (twitch) slugs.add(TWITCH_PLUGIN_ID);
    else slugs.delete(TWITCH_PLUGIN_ID);
    usePluginStore.setState({ activeSlugs: slugs });
}

beforeEach(() => {
    bot.connected = true;
    setAuthToken('test-admin-token');
    server.use(http.get('*/plugins/twitch/admin/stream-announce-channel', () => HttpResponse.json({ channelId: null })));
    vi.mocked(useChannelBindings).mockReturnValue({
        bindings: { isLoading: false, isError: false, data: { data: [] } },
        updateBinding: { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, error: null, reset: vi.fn() },
        createBinding: { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, error: null, reset: vi.fn() },
        deleteBinding: { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, error: null, reset: vi.fn() },
    } as unknown as ReturnType<typeof useChannelBindings>);
});
afterEach(() => usePluginStore.setState({ activeSlugs: initialSlugs }));

describe('DiscordChannelsPage — Stream Announcements Channel (ROK-2415)', () => {
    it('twitch plugin active + bot connected → exactly one Stream Announcements Channel dropdown, after Lineup', async () => {
        activate(true);
        renderWithProviders(<DiscordChannelsPage />);
        expect(await screen.findByRole('combobox', { name: LABEL })).toBeInTheDocument();
        expect(screen.getAllByRole('combobox', { name: LABEL })).toHaveLength(1);
        const lineup = screen.getByRole('combobox', { name: 'Lineup Channel' });
        const stream = screen.getByRole('combobox', { name: LABEL });
        expect(lineup.compareDocumentPosition(stream) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        for (const c of TEXT_CHANNELS) {
            expect(within(stream).getByRole('option', { name: `#${c.name}` })).toHaveValue(c.id);
        }
    });

    it('twitch plugin inactive → no Stream Announcements Channel dropdown', async () => {
        activate(false);
        renderWithProviders(<DiscordChannelsPage />);
        expect(await screen.findByRole('combobox', { name: 'Lineup Channel' })).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: LABEL })).not.toBeInTheDocument();
    });

    it('bot offline → no Stream Announcements Channel dropdown (no selectors at all)', async () => {
        activate(true);
        bot.connected = false;
        renderWithProviders(<DiscordChannelsPage />);
        expect(await screen.findByText(/The Discord bot is not connected/)).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: LABEL })).not.toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: 'Lineup Channel' })).not.toBeInTheDocument();
    });
});
