/**
 * ROK-2332: when the profile owner turned `show_activity` off, the api keeps
 * each response's shape and empties the activity data for other viewers
 * (ROK-2377 #35 convention). The profile sections must fall back to their
 * existing empty rendering: library and wishlist disappear, hearted games
 * keep their hearts but lose the playtime line.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/render-helpers';

const hooks = vi.hoisted(() => ({
    useUserSteamLibrary: vi.fn(),
    useUserSteamWishlist: vi.fn(),
}));
vi.mock('../../hooks/use-user-profile', () => ({
    ...hooks,
    useUserSteamLibraryModal: () => ({ items: [], isLoading: false }),
    useUserSteamWishlistModal: () => ({ items: [], isLoading: false }),
}));
vi.mock('./steam-library-modal', () => ({ SteamLibraryModal: () => null }));
vi.mock('./steam-wishlist-modal', () => ({ SteamWishlistModal: () => null }));

import { SteamLibrarySection } from './user-profile-extra-sections';
import { SteamWishlistSection } from './steam-wishlist-section';
import { HeartedGameCard } from './user-profile-components';

const hiddenPage = { data: [], meta: { total: 0, page: 1, limit: 10, hasMore: false } };
const noPricing = new Map();

beforeEach(() => {
    hooks.useUserSteamLibrary.mockReturnValue({ data: hiddenPage, isLoading: false });
    hooks.useUserSteamWishlist.mockReturnValue({ data: hiddenPage, isLoading: false });
});

describe('owner hid their activity (show_activity off)', () => {
    it('the Steam Library section renders nothing', () => {
        const { container } = renderWithProviders(<SteamLibrarySection userId={7} pricingMap={noPricing} />);
        expect(container.innerHTML).toBe('');
    });

    it('the Steam Wishlist section renders nothing', () => {
        const { container } = renderWithProviders(<SteamWishlistSection userId={7} pricingMap={noPricing} />);
        expect(container.innerHTML).toBe('');
    });

    it('a hearted game keeps its card but shows no playtime', () => {
        const game = { id: 3, igdbId: null, name: 'Valheim', slug: 'valheim', coverUrl: null, playtimeSeconds: null };
        renderWithProviders(<HeartedGameCard game={game} />);
        expect(screen.getByText('Valheim')).toBeInTheDocument();
        expect(screen.queryByText(/\b\d+[hm]\b/), 'no playtime line').toBeNull();
    });
});

describe('signed out (queries disabled, no data)', () => {
    it('library and wishlist render nothing and do not crash', () => {
        hooks.useUserSteamLibrary.mockReturnValue({ data: undefined, isLoading: false });
        hooks.useUserSteamWishlist.mockReturnValue({ data: undefined, isLoading: false });
        const lib = renderWithProviders(<SteamLibrarySection userId={7} pricingMap={noPricing} />);
        const wish = renderWithProviders(<SteamWishlistSection userId={7} pricingMap={noPricing} />);
        expect(lib.container.innerHTML).toBe('');
        expect(wish.container.innerHTML).toBe('');
    });
});
