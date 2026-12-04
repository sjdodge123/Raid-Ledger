/**
 * ROK-2372 (D6, Q3/Q4) — a lock-in of a poll converted from a WoW dungeon/raid
 * LFG group pre-fills the dungeon, its roster shape and its name as the title;
 * the roster outranks the auto-picked event type's defaults, every field stays
 * editable, and without the pre-fill the form keeps today's defaults.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EventResponseDto } from '@raid-ledger/contract';
import { CreateEventForm } from './create-event-form';

window.HTMLElement.prototype.scrollIntoView = vi.fn();

vi.mock('react-router-dom', async () => ({ ...(await vi.importActual('react-router-dom')), useNavigate: () => vi.fn() }));
vi.mock('../../lib/api-client', () => ({ createEvent: vi.fn(), updateEvent: vi.fn(), inviteCharacters: vi.fn() }));
vi.mock('./use-create-event-mutation', async (orig) => {
    const actual = await orig<typeof import('./use-create-event-mutation')>();
    return { ...actual, useCreateEventMutation: vi.fn(actual.useCreateEventMutation) };
});
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../../stores/timezone-store', () => ({
    useTimezoneStore: vi.fn((sel: (s: { resolved: string }) => unknown) => sel({ resolved: 'America/New_York' })),
}));
vi.mock('../../lib/timezone-utils', () => ({ getTimezoneAbbr: vi.fn(() => 'EST') }));
vi.mock('../../hooks/use-event-templates', () => ({
    useEventTemplates: vi.fn(() => ({ data: null })),
    useCreateTemplate: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
    useDeleteTemplate: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
}));
vi.mock('../../hooks/use-game-registry', () => ({
    useGameRegistry: vi.fn(() => ({ games: [{ id: 5, name: 'WoW Forever', slug: 'wow-forever' }] })),
    useEventTypes: vi.fn(() => ({ data: { data: [
        { id: 7, name: 'Raid', slug: 'raid', defaultPlayerCap: 10 },
        { id: 8, name: 'Dungeon', slug: 'dungeon', defaultPlayerCap: 5, requiresComposition: true, defaultDurationMinutes: 90 },
        // ROK-2372 verify step 5: the 20-man type is listed before the 40-man one, as on a Classic game.
        { id: 9, name: '20-Man Raid', slug: 'classic-20-raid', defaultPlayerCap: 20, requiresComposition: true, defaultDurationMinutes: 150 },
        { id: 10, name: '40-Man Raid', slug: 'classic-40-raid', defaultPlayerCap: 40, requiresComposition: true, defaultDurationMinutes: 180 },
    ] } })),
}));
vi.mock('../../hooks/use-want-to-play', () => ({ useWantToPlay: vi.fn(() => ({ count: 0, isLoading: false })) }));
// The content-browser slot echoes what it was handed, so the test sees the selection the chip renders from.
vi.mock('../../plugins', () => ({
    PluginSlot: vi.fn(({ name, context }: { name: string; context: { contentType: string; selectedInstances: Array<{ name: string }> } }) => (
        name !== 'event-create:content-browser' ? null
            : <div data-testid="content-browser" data-type={context.contentType}>{context.selectedInstances.map((i) => i.name).join(',')}</div>
    )),
}));
vi.mock('./game-search-input', () => ({ GameSearchInput: vi.fn(() => <div data-testid="game-search-input" />) }));

const GAME = { id: 5, name: 'WoW Forever', slug: 'wow-forever', coverUrl: null };
const WC = { id: 90000004, name: 'Wailing Caverns', shortName: 'WC', category: 'dungeon', minimumLevel: 15, maximumLevel: 25 };
const BWL = { id: 90000101, name: 'Blackwing Lair', shortName: 'BWL', category: 'raid', minimumLevel: 60, maximumLevel: 60, maxPlayers: null };
const LOCK_IN = { schedulingMatchId: 41, schedulingLineupId: 40, initialStartTime: '2030-01-08T20:00:00.000Z' };

function renderForm(props: Parameters<typeof CreateEventForm>[0]) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={qc}><MemoryRouter><CreateEventForm {...props} /></MemoryRouter></QueryClientProvider>);
}

const slots = () => ['Tank', 'Healer', 'DPS'].map((r) => (screen.getByLabelText(`${r} slots`) as HTMLInputElement).value);

describe('CreateEventForm — LFG lock-in pre-fill (ROK-2372)', () => {
    it('sets the dungeon, the 1/1/3 roster and the instance name as the title', () => {
        renderForm({ ...LOCK_IN, initialGame: GAME, initialInstances: [WC], initialTitle: 'Wailing Caverns', initialRoster: { tank: 1, healer: 1, dps: 3 } });
        expect(screen.getByTestId('content-browser')).toHaveTextContent('Wailing Caverns');
        expect(screen.getByLabelText(/Event Title/)).toHaveValue('Wailing Caverns');
        expect(slots()).toEqual(['1', '1', '3']);
        expect(screen.getByLabelText('Max Attendees')).toHaveValue(5);
    });

    it("keeps the group's roster over the auto-picked Dungeon type's 5-player default", () => {
        renderForm({ ...LOCK_IN, initialGame: GAME, initialInstances: [WC], initialTitle: 'Wailing Caverns', initialRoster: { tank: 2, healer: 3, dps: 5 } });
        expect(screen.getByRole('combobox', { name: 'Event Type' })).toHaveValue('8');
        expect(slots()).toEqual(['2', '3', '5']);
        expect(screen.getByLabelText('Max Attendees')).toHaveValue(10);
    });

    it("picks the raid's own size — 40-Man Raid and its duration — for a 40-player raid (verify step 5)", () => {
        renderForm({ ...LOCK_IN, initialGame: GAME, initialInstances: [BWL], initialTitle: 'Blackwing Lair', initialRoster: { tank: 4, healer: 10, dps: 26 } });
        expect(screen.getByRole('combobox', { name: 'Event Type' })).toHaveValue('10');
        expect(screen.getByRole('radio', { name: '3h' })).toBeChecked();
        expect(slots()).toEqual(['4', '10', '26']);
        expect(screen.getByLabelText('Max Attendees')).toHaveValue(40);
    });

    it('lets the organizer switch the auto-picked raid type', () => {
        renderForm({ ...LOCK_IN, initialGame: GAME, initialInstances: [BWL], initialTitle: 'Blackwing Lair', initialRoster: { tank: 4, healer: 10, dps: 26 } });
        fireEvent.change(screen.getByRole('combobox', { name: 'Event Type' }), { target: { value: '9' } });
        expect(screen.getByRole('combobox', { name: 'Event Type' })).toHaveValue('9');
    });

    it('leaves the pre-filled title editable', () => {
        renderForm({ ...LOCK_IN, initialGame: GAME, initialInstances: [WC], initialTitle: 'Wailing Caverns', initialRoster: { tank: 1, healer: 1, dps: 3 } });
        fireEvent.change(screen.getByLabelText(/Event Title/), { target: { value: 'WC farm run' } });
        expect(screen.getByLabelText(/Event Title/)).toHaveValue('WC farm run');
    });

    it.each([['null', null], ['absent', undefined]])('keeps the defaults when the pre-fill is %s', (_label, value) => {
        renderForm({ ...LOCK_IN, initialGame: GAME, ...(value === null ? { initialTitle: null, initialRoster: null } : {}) });
        // Today's default: the auto-suggested game name and a generic roster.
        expect(screen.getByLabelText(/Event Title/)).toHaveValue('WoW Forever');
        expect(screen.queryByLabelText('Tank slots')).not.toBeInTheDocument();
    });

    it('ignores the pre-fill in edit mode', () => {
        const event = { id: 1, title: 'Old', startTime: '2026-08-20T20:00:00.000Z', endTime: '2026-08-20T23:00:00.000Z', game: GAME, contentInstances: [] };
        renderForm({ event: event as unknown as EventResponseDto, initialTitle: 'Wailing Caverns', initialRoster: { tank: 1, healer: 1, dps: 3 } });
        expect(screen.getByLabelText(/Event Title/)).toHaveValue('Old');
    });
});
