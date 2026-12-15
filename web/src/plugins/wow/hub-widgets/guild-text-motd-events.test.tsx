/** ROK-2458 — "Follow this week's events" in the Guild message editor: switch, opener, timezone, locked preview, the one PUT. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { GuildIngameText, GuildMotdEvents, PutGuildIngameText } from '@raid-ledger/contract';
import { server } from '../../../test/mocks/server';
import { createTestQueryClient, renderWithProviders } from '../../../test/render-helpers';
import { guildIngameTextKey } from '../hooks/use-guild-ingame-text';
import {
    GUILD_INGAME_TEXT_URL, INFO_UPDATED_AT, MOTD_UPDATED_AT, buildGuildIngameText, buildIngameField, buildMotdEvents,
    guildIngameTextGetHandler,
} from '../../../test/mocks/guild-ingame-text-handlers';
import GuildTextDialog from './guild-text-dialog';
import { MOTD_EVENTS_COPY as COPY } from './guild-text-motd-events.copy';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/toast', () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock('../../../hooks/use-media-query', () => ({ useMediaQuery: () => true }));

const COMPOSED = 'Raids need you! Open spots this week (times EST): Tue 8pm Molten Core (tank). Sign up: raid.gamernight.net';

function textWith(events: Partial<GuildMotdEvents>): GuildIngameText {
    const base = buildGuildIngameText(
        buildIngameField({ text: events.enabled === true ? COMPOSED : 'Raid tonight' }),
        buildIngameField({ text: 'Loot: EPGP', updatedAt: INFO_UPDATED_AT }),
        true,
    );
    return { ...base, motdEvents: buildMotdEvents(events) };
}

/** PUT handler recording each body; answers `reply` (status + body) or the GET fixture. */
function capturePut(ok: GuildIngameText, reply?: { status: number; body: object }) {
    const bodies: PutGuildIngameText[] = [];
    server.use(http.put(GUILD_INGAME_TEXT_URL, async ({ request }) => {
        bodies.push((await request.json()) as PutGuildIngameText);
        return reply === undefined ? HttpResponse.json(ok) : HttpResponse.json(reply.body, { status: reply.status });
    }));
    return bodies;
}

async function renderDialog(body: GuildIngameText) {
    server.use(guildIngameTextGetHandler(body));
    const onClose = vi.fn();
    renderWithProviders(<GuildTextDialog guildId={5} onClose={onClose} />);
    await screen.findByTestId('guild-text-motd-events-switch');
    return onClose;
}

const sw = () => screen.getByTestId('guild-text-motd-events-switch');
const opener = () => screen.getByTestId('guild-text-motd-opener') as HTMLInputElement;
const preview = () => screen.getByTestId('guild-text-motd-preview') as HTMLTextAreaElement;
const save = () => fireEvent.click(screen.getByTestId('guild-text-save'));

beforeEach(() => toastError.mockClear());

describe('Follow this week\'s events — the switch (ROK-2458 §5b)', () => {
    it('off: shows the switch with its hint and today\'s editable MOTD field, no opener or timezone', async () => {
        await renderDialog(textWith({ enabled: false }));
        expect(sw()).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByText(COPY.switchHint)).toBeInTheDocument();
        expect(screen.getByTestId('guild-text-input-motd')).not.toHaveAttribute('readonly');
        expect(screen.queryByTestId('guild-text-motd-opener')).toBeNull();
        expect(screen.queryByTestId('guild-text-timezone')).toBeNull();
        expect(screen.queryByTestId('guild-text-motd-events-unsaved')).toBeNull();
    });

    it('on in the draft: opener, timezone and a locked read-only preview, plus "Not saved yet" until it matches again', async () => {
        await renderDialog(textWith({ enabled: false }));
        fireEvent.click(sw());
        expect(screen.getByTestId('guild-text-motd-events-unsaved')).toHaveTextContent(COPY.notSaved);
        expect(screen.getByTestId('guild-text-motd-events-unsaved')).toHaveClass('text-warning', 'text-xs');
        expect(opener().value).toBe('Raids need you!');
        expect(opener().maxLength).toBe(60);
        expect(screen.getByTestId('guild-text-motd-opener-count')).toHaveTextContent(/15\s*\/\s*60/);
        expect(screen.getByText(COPY.openerHint)).toBeInTheDocument();
        expect(preview()).toHaveAttribute('readonly');
        expect(preview()).toHaveAttribute('aria-readonly', 'true');
        expect(preview()).toHaveAttribute('data-locked', 'true');
        expect(preview().value).toBe(COMPOSED);
        expect(screen.getByText(COPY.previewHint)).toBeInTheDocument();
        expect(screen.queryByTestId('guild-text-input-motd')).toBeNull();
        fireEvent.click(sw());
        expect(screen.queryByTestId('guild-text-motd-events-unsaved')).toBeNull();
        expect(screen.getByTestId('guild-text-input-motd')).toBeInTheDocument();
    });

    it('the timezone select starts with "Community default (EST)" and offers UTC', async () => {
        await renderDialog(textWith({ enabled: true }));
        const select = screen.getByTestId('guild-text-timezone') as HTMLSelectElement;
        expect(select.value).toBe('');
        expect(select.options[0]?.textContent).toBe('Community default (EST)');
        expect(within(select).getByRole('option', { name: 'Coordinated Universal Time (UTC)' })).toBeInTheDocument();
    });

    it('keeps "Community default (EST)" while a guild zone is stored', async () => {
        await renderDialog(textWith({ enabled: true, timezone: 'Europe/London', effectiveTimezone: 'Europe/London', timezoneAbbr: 'GMT' }));
        const select = screen.getByTestId('guild-text-timezone') as HTMLSelectElement;
        expect(select.value).toBe('Europe/London');
        expect(select.options[0]?.textContent).toBe('Community default (EST)');
    });

    it('an unsaved timezone pick says the preview times change on save, and the preview keeps the saved zone', async () => {
        await renderDialog(textWith({ enabled: true }));
        const select = screen.getByTestId('guild-text-timezone');
        expect(screen.getByText(COPY.timezoneHint)).toBeInTheDocument();
        fireEvent.change(select, { target: { value: 'UTC' } });
        expect(screen.getByText('The preview still shows EST times. They change to UTC when you save.')).toBeInTheDocument();
        expect(screen.queryByText(COPY.timezoneHint)).toBeNull();
        expect(preview().value).toBe(COMPOSED);
        fireEvent.change(select, { target: { value: '' } });
        expect(screen.getByText(COPY.timezoneHint)).toBeInTheDocument();
    });

    it('applies an opener edit to the live preview by prefix replacement', async () => {
        await renderDialog(textWith({ enabled: true }));
        fireEvent.change(opener(), { target: { value: 'Come raid!' } });
        expect(preview().value).toBe(`Come raid!${COMPOSED.slice('Raids need you!'.length)}`);
    });
});

describe('Follow this week\'s events — the one PUT (D1 revised)', () => {
    it('turning it on sends only the motdEvents block, never the MOTD text', async () => {
        const bodies = capturePut(textWith({ enabled: true }));
        const onClose = await renderDialog(textWith({ enabled: false }));
        fireEvent.click(sw());
        save();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(bodies).toEqual([{ motdEvents: { enabled: true, opener: 'Raids need you!', timezone: null } }]);
    });

    it('an opener + timezone change rides with an Info edit in the same body', async () => {
        const bodies = capturePut(textWith({ enabled: true }));
        const onClose = await renderDialog(textWith({ enabled: true }));
        fireEvent.change(opener(), { target: { value: 'Come raid!' } });
        fireEvent.change(screen.getByTestId('guild-text-timezone'), { target: { value: 'UTC' } });
        fireEvent.change(screen.getByTestId('guild-text-input-info'), { target: { value: 'Loot: council' } });
        save();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(bodies).toEqual([{
            motdEvents: { enabled: true, opener: 'Come raid!', timezone: 'UTC' },
            info: 'Loot: council', baseInfoUpdatedAt: INFO_UPDATED_AT,
        }]);
    });

    it('an Info-only edit while following sends no motdEvents block', async () => {
        const bodies = capturePut(textWith({ enabled: true }));
        const onClose = await renderDialog(textWith({ enabled: true }));
        fireEvent.change(screen.getByTestId('guild-text-input-info'), { target: { value: 'Loot: council' } });
        save();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(bodies).toEqual([{ info: 'Loot: council', baseInfoUpdatedAt: INFO_UPDATED_AT }]);
    });

    it('turning it off keeps the composed text editable and sends the edit with the block', async () => {
        const bodies = capturePut(textWith({ enabled: false }));
        const onClose = await renderDialog(textWith({ enabled: true }));
        fireEvent.click(sw());
        const motd = screen.getByTestId('guild-text-input-motd') as HTMLTextAreaElement;
        expect(motd.value).toBe(COMPOSED);
        fireEvent.change(motd, { target: { value: 'Raid tonight 8pm' } });
        save();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(bodies).toEqual([{
            motdEvents: { enabled: false, opener: 'Raids need you!', timezone: null },
            motd: 'Raid tonight 8pm', baseMotdUpdatedAt: MOTD_UPDATED_AT,
        }]);
    });
});

const FRESH = 'Raids need you! Open spots this week (times EST): Thu 8pm Blackwing Lair (dps). Sign up: raid.gamernight.net';

/** Mounts from cached `cached` while the forced refetch answers `fresh` once `gate` resolves. */
async function renderFromCache(cached: GuildIngameText, fresh: GuildIngameText) {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    server.use(http.get(GUILD_INGAME_TEXT_URL, async () => { await gate; return HttpResponse.json(fresh); }));
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(guildIngameTextKey(5), cached);
    const cachedAt = queryClient.getQueryState(guildIngameTextKey(5))?.dataUpdatedAt ?? 0;
    renderWithProviders(<GuildTextDialog guildId={5} onClose={vi.fn()} />, { queryClient });
    await screen.findByTestId('guild-text-motd-events-switch');
    const landed = () => waitFor(() =>
        expect(queryClient.getQueryState(guildIngameTextKey(5))?.dataUpdatedAt).toBeGreaterThan(cachedAt));
    return { release, landed };
}

describe('Follow this week\'s events — a refetch with a fresh preview (no save)', () => {
    it('a clean editor adopts the refetched preview and behind state', async () => {
        const cached = textWith({ enabled: true, preview: COMPOSED });
        const fresh = { ...cached, motdEvents: buildMotdEvents({ enabled: true, preview: FRESH, inGameBehind: true }) };
        const { release, landed } = await renderFromCache(cached, fresh);
        expect(preview().value).toBe(COMPOSED);
        release();
        await landed();
        await waitFor(() => expect(preview().value).toBe(FRESH));
    });

    it('a dirty draft keeps its typed opener and shows the refetched preview', async () => {
        const cached = textWith({ enabled: true, preview: COMPOSED });
        const fresh = { ...cached, motdEvents: buildMotdEvents({ enabled: true, preview: FRESH }) };
        const { release, landed } = await renderFromCache(cached, fresh);
        fireEvent.change(opener(), { target: { value: 'Come raid!' } });
        release();
        await landed();
        await waitFor(() => expect(preview().value).toBe(`Come raid!${FRESH.slice('Raids need you!'.length)}`));
        expect(opener().value).toBe('Come raid!');
    });
});

describe('Follow this week\'s events — save errors', () => {
    it('a 400 { motdEvents } shows under the opening line and keeps the dialog open', async () => {
        capturePut(textWith({ enabled: true }), { status: 400, body: { motdEvents: ['The | character cannot be used in game'] } });
        const onClose = await renderDialog(textWith({ enabled: false }));
        fireEvent.click(sw());
        save();
        expect(await screen.findByText('The | character cannot be used in game')).toBeInTheDocument();
        expect(screen.queryByTestId('guild-text-error')).toBeNull();
        expect(toastError).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('any other failure of a settings save toasts the settings copy', async () => {
        capturePut(textWith({ enabled: true }), { status: 500, body: { message: 'boom' } });
        await renderDialog(textWith({ enabled: false }));
        fireEvent.click(sw());
        save();
        await waitFor(() => expect(toastError).toHaveBeenCalledWith(COPY.settingsError));
        expect(screen.queryByTestId('guild-text-error')).toBeNull();
    });

    it('a 409 MOTD_FOLLOWS_EVENTS on a text-only save shows the text error banner', async () => {
        capturePut(textWith({ enabled: true }), { status: 409, body: { message: 'Follows events', code: 'MOTD_FOLLOWS_EVENTS' } });
        await renderDialog(textWith({ enabled: false }));
        fireEvent.change(screen.getByTestId('guild-text-input-motd'), { target: { value: 'Mine' } });
        save();
        expect(await screen.findByTestId('guild-text-error')).toBeInTheDocument();
        expect(toastError).not.toHaveBeenCalled();
    });
});
