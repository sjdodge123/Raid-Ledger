import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { GameLibraryTable } from './GameLibraryTable';
import { at } from '../../test/defined';

// Mock toast
vi.mock('../../lib/toast', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

// Mock the hook
const mockDeleteGame = {
    mutateAsync: vi.fn(),
    isPending: false,
};

const mockHideGame = {
    mutateAsync: vi.fn(),
    isPending: false,
};

const mockUnbanGame = {
    mutateAsync: vi.fn(),
    isPending: false,
};

const mockUnhideGame = {
    mutateAsync: vi.fn(),
    isPending: false,
};

const mockSentinelRef = vi.fn();

const mockGames = {
    items: [] as Array<{
        id: number;
        igdbId: number;
        name: string;
        slug: string;
        coverUrl: string | null;
        cachedAt: string;
        hidden?: boolean;
    banned?: boolean;
    }>,
    total: 0,
    isLoading: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    error: null as Error | null,
    sentinelRef: mockSentinelRef,
    refetch: vi.fn(),
};

/** Records every (search, limit, showHidden) the component hands the query hook. */
const mockUseAdminGamesArgs = vi.fn();

/** The search term of the most recent query-hook call. */
function lastQueriedSearch(): string {
    const calls = mockUseAdminGamesArgs.mock.calls;
    return at(calls, -1)[0];
}

vi.mock('../../hooks/use-admin-games', () => ({
    useAdminGames: (...args: unknown[]) => (mockUseAdminGamesArgs(...args), {
        games: mockGames,
        banGame: mockDeleteGame,
        unbanGame: mockUnbanGame,
        hideGame: mockHideGame,
        unhideGame: mockUnhideGame,
    }),
}));

// Mock useScrollDirection
vi.mock('../../hooks/use-scroll-direction', () => ({
    useScrollDirection: () => 'up',
}));

function makeGame(overrides = {}) {
    return {
        id: 1,
        igdbId: 1942,
        name: 'World of Warcraft',
        slug: 'world-of-warcraft',
        coverUrl: 'https://images.igdb.com/igdb/image/upload/wow.jpg',
        cachedAt: '2025-01-15T10:00:00Z',
        ...overrides,
    };
}

describe('GameLibraryTable — Loading & empty states', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGames.items = [];
        mockGames.total = 0;
        mockGames.isLoading = false;
        mockGames.isFetchingNextPage = false;
        mockGames.hasNextPage = false;
        mockGames.error = null;
        mockDeleteGame.isPending = false;
        mockDeleteGame.mutateAsync = vi.fn();
        mockUnbanGame.isPending = false;
        mockUnbanGame.mutateAsync = vi.fn();
        mockHideGame.isPending = false;
        mockHideGame.mutateAsync = vi.fn();
        mockUnhideGame.isPending = false;
        mockUnhideGame.mutateAsync = vi.fn();
    });

    // ── Loading & empty states ──────────────────────────────────

    it('shows loading indicator when isLoading is true', () => {
        mockGames.isLoading = true;
        render(<GameLibraryTable />);
        expect(screen.getByText('Loading games...')).toBeInTheDocument();
    });

    it('shows empty state when data has no games and no search', () => {
        mockGames.items = [];
        render(<GameLibraryTable />);
        expect(
            screen.getByText('No games in library yet. Run a sync to populate.'),
        ).toBeInTheDocument();
    });

    // ── Mobile card layout (<768px, rendered via md:hidden) ─────

    it('renders game name in mobile card', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        render(<GameLibraryTable />);
        // Name appears in both mobile and desktop, but we verify at least one instance
        expect(screen.getAllByText('World of Warcraft').length).toBeGreaterThanOrEqual(1);
    });

});

describe('GameLibraryTable — Search (SearchInput owns the debounce)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGames.items = [];
        mockGames.total = 0;
        mockGames.isLoading = false;
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows search-specific empty message when search yields no results', () => {
        vi.useFakeTimers();
        mockGames.items = [];
        render(<GameLibraryTable />);

        // No search yet: the library-empty message, not the search-specific one
        expect(
            screen.queryByText('No games match your search.'),
        ).not.toBeInTheDocument();

        // Typing a term and letting the SearchInput debounce settle drives the query
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search games' }), { target: { value: 'zzz' } });
        act(() => { vi.advanceTimersByTime(300); });
        expect(screen.getByText('No games match your search.')).toBeInTheDocument();
    });

    // ── Search input ────────────────────────────────────────────

    it('renders a search input', () => {
        render(<GameLibraryTable />);
        expect(screen.getByPlaceholderText('Search games...')).toBeInTheDocument();
    });

    it('updates search input value on change', () => {
        render(<GameLibraryTable />);
        const searchInput = screen.getByRole('searchbox', { name: 'Search games' }) as HTMLInputElement;
        fireEvent.change(searchInput, { target: { value: 'Warcraft' } });
        expect(searchInput.value).toBe('Warcraft');
    });

    it('hands the query hook the search term only after the 300ms debounce', () => {
        vi.useFakeTimers();
        render(<GameLibraryTable />);
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search games' }), { target: { value: 'Warcraft' } });

        act(() => { vi.advanceTimersByTime(299); });
        expect(lastQueriedSearch()).toBe('');

        act(() => { vi.advanceTimersByTime(1); });
        expect(lastQueriedSearch()).toBe('Warcraft');
    });

    it('Clear search empties the box and re-queries the whole library at once', () => {
        vi.useFakeTimers();
        render(<GameLibraryTable />);
        const searchInput = screen.getByRole('searchbox', { name: 'Search games' }) as HTMLInputElement;
        fireEvent.change(searchInput, { target: { value: 'Warcraft' } });
        act(() => { vi.advanceTimersByTime(300); });
        expect(lastQueriedSearch()).toBe('Warcraft');

        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(searchInput.value).toBe('');
        expect(lastQueriedSearch()).toBe('');
    });
});

describe('GameLibraryTable — Mobile delete button — 44×44px touch target', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGames.items = [];
        mockGames.total = 0;
        mockGames.isLoading = false;
        mockGames.isFetchingNextPage = false;
        mockGames.hasNextPage = false;
        mockGames.error = null;
        mockDeleteGame.isPending = false;
        mockDeleteGame.mutateAsync = vi.fn();
        mockUnbanGame.isPending = false;
        mockUnbanGame.mutateAsync = vi.fn();
        mockHideGame.isPending = false;
        mockHideGame.mutateAsync = vi.fn();
        mockUnhideGame.isPending = false;
        mockUnhideGame.mutateAsync = vi.fn();
    });

    it('renders IGDB ID in mobile card', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        render(<GameLibraryTable />);
        // Mobile shows "IGDB ID: 1942"
        expect(screen.getByText('IGDB ID: 1942')).toBeInTheDocument();
    });

    it('renders cached date in mobile card', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        render(<GameLibraryTable />);
        const cachedDate = new Date('2025-01-15T10:00:00Z').toLocaleDateString();
        // Appears as "Cached: <date>" in mobile
        expect(screen.getByText(`Cached: ${cachedDate}`)).toBeInTheDocument();
    });

    it('renders cover image when coverUrl is provided', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        const { container } = render(<GameLibraryTable />);
        const imgs = container.querySelectorAll('img');
        expect(imgs.length).toBeGreaterThan(0);
        expect(imgs[0]).toHaveAttribute('src', 'https://images.igdb.com/igdb/image/upload/wow.jpg');
    });

    it('renders placeholder div when coverUrl is null', () => {
        mockGames.items = [makeGame({ coverUrl: null })];
        mockGames.total = 1;
        const { container } = render(<GameLibraryTable />);
        // No img tag should be present
        expect(container.querySelector('img')).not.toBeInTheDocument();
    });

    // ── Mobile delete button — 44×44px touch target ─────────────

    it('mobile delete button exists in mobile card', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        const { container } = render(<GameLibraryTable />);
        // The mobile card container is md:hidden; find all buttons with the 44px sizing
        const mobileCard = container.querySelector('.md\\:hidden');
        const deleteBtn = mobileCard?.querySelector('button[title="Remove game"]');
        expect(deleteBtn).toBeInTheDocument();
    });

});

describe('GameLibraryTable — Desktop table layout (hidden md:block)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGames.items = [];
        mockGames.total = 0;
        mockGames.isLoading = false;
        mockGames.isFetchingNextPage = false;
        mockGames.hasNextPage = false;
        mockGames.error = null;
        mockDeleteGame.isPending = false;
        mockDeleteGame.mutateAsync = vi.fn();
        mockUnbanGame.isPending = false;
        mockUnbanGame.mutateAsync = vi.fn();
        mockHideGame.isPending = false;
        mockHideGame.mutateAsync = vi.fn();
        mockUnhideGame.isPending = false;
        mockUnhideGame.mutateAsync = vi.fn();
    });

    it('mobile delete button is disabled while deleteGame is pending', () => {
        mockDeleteGame.isPending = true;
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        const { container } = render(<GameLibraryTable />);
        const mobileCard = container.querySelector('.md\\:hidden');
        const deleteBtn = mobileCard?.querySelector('button[title="Remove game"]');
        expect(deleteBtn).toBeDisabled();
    });

    // ── Desktop table layout (hidden md:block) ──────────────────

    it('renders table with Game, IGDB ID, Cached headers in desktop layout', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        render(<GameLibraryTable />);
        expect(screen.getByText('Game')).toBeInTheDocument();
        expect(screen.getByText('IGDB ID')).toBeInTheDocument();
        expect(screen.getByText('Cached')).toBeInTheDocument();
    });

    it('desktop table shows game IGDB ID in table cell', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        render(<GameLibraryTable />);
        // The IGDB ID in the table is rendered as plain number, not "IGDB ID: ..."
        // getAllByText because mobile also has "IGDB ID: 1942"
        const igdbTexts = screen.getAllByText(/1942/);
        expect(igdbTexts.length).toBeGreaterThan(0);
    });

    it('desktop delete button is disabled while deleteGame is pending', () => {
        mockDeleteGame.isPending = true;
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        const { container } = render(<GameLibraryTable />);
        const desktopTable = container.querySelector('.hidden.md\\:block');
        const deleteBtn = desktopTable?.querySelector('button[title="Remove game"]');
        expect(deleteBtn).toBeDisabled();
    });

    // ── Delete interaction ───────────────────────────────────────

});

describe('GameLibraryTable — Infinite scroll sentinel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGames.items = [];
        mockGames.total = 0;
        mockGames.isLoading = false;
        mockGames.isFetchingNextPage = false;
        mockGames.hasNextPage = false;
        mockGames.error = null;
        mockDeleteGame.isPending = false;
        mockDeleteGame.mutateAsync = vi.fn();
        mockUnbanGame.isPending = false;
        mockUnbanGame.mutateAsync = vi.fn();
        mockHideGame.isPending = false;
        mockHideGame.mutateAsync = vi.fn();
        mockUnhideGame.isPending = false;
        mockUnhideGame.mutateAsync = vi.fn();
    });

    it('calls deleteGame.mutateAsync after confirm dialog approval', async () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;
        mockDeleteGame.mutateAsync.mockResolvedValue({ success: true, message: 'Deleted' });

        render(<GameLibraryTable />);
        const deleteButtons = screen.getAllByTitle('Remove game');
        fireEvent.click(at(deleteButtons, 0));
        fireEvent.click(await screen.findByTestId('confirm-dialog-confirm'));

        await waitFor(() => {
            expect(mockDeleteGame.mutateAsync).toHaveBeenCalledWith(1);
        });
    });

    it('does not call deleteGame.mutateAsync when confirm dialog is cancelled', async () => {
        mockGames.items = [makeGame()];
        mockGames.total = 1;

        render(<GameLibraryTable />);
        const deleteButtons = screen.getAllByTitle('Remove game');
        fireEvent.click(at(deleteButtons, 0));
        fireEvent.click(await screen.findByTestId('confirm-dialog-cancel'));
        await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());

        expect(mockDeleteGame.mutateAsync).not.toHaveBeenCalled();
    });

    // ── Infinite scroll sentinel ────────────────────────────────

    it('does not show infinite scroll sentinel when there are no items', () => {
        mockGames.items = [];
        render(<GameLibraryTable />);
        expect(screen.queryByText("You've reached the end")).not.toBeInTheDocument();
    });

    it('shows total game count when items are present', () => {
        mockGames.items = [makeGame()];
        mockGames.total = 50;
        render(<GameLibraryTable />);
        expect(screen.getByText('50 games')).toBeInTheDocument();
    });

    // ── Multiple games rendered ──────────────────────────────────

});

describe('GameLibraryTable — part 5', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGames.items = [];
        mockGames.total = 0;
        mockGames.isLoading = false;
        mockGames.isFetchingNextPage = false;
        mockGames.hasNextPage = false;
        mockGames.error = null;
        mockDeleteGame.isPending = false;
        mockDeleteGame.mutateAsync = vi.fn();
        mockUnbanGame.isPending = false;
        mockUnbanGame.mutateAsync = vi.fn();
        mockHideGame.isPending = false;
        mockHideGame.mutateAsync = vi.fn();
        mockUnhideGame.isPending = false;
        mockUnhideGame.mutateAsync = vi.fn();
    });

    it('renders a card for each game in the list', () => {
        const games = [
            makeGame({ id: 1, name: 'World of Warcraft', igdbId: 1942 }),
            makeGame({ id: 2, name: 'Final Fantasy XIV', igdbId: 4083 }),
        ];
        mockGames.items = games;
        mockGames.total = 2;
        render(<GameLibraryTable />);
        expect(screen.getAllByText('World of Warcraft').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('Final Fantasy XIV').length).toBeGreaterThanOrEqual(1);
    });

});
