/**
 * ROK-2332: hearted games, Steam library, Steam wishlist and the taste
 * profile are sign-in only. Signed out, the hooks never call the api (it
 * would answer 401); signed in, they fetch and pass the api's response
 * through unchanged — including the emptied shape the api returns when the
 * owner turned `show_activity` off.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const api = vi.hoisted(() => ({
    getUserHeartedGames: vi.fn(),
    getUserSteamLibrary: vi.fn(),
    getUserSteamWishlist: vi.fn(),
    getTasteProfile: vi.fn(),
}));
const auth = vi.hoisted(() => ({ user: null as { id: number } | null }));

vi.mock('../lib/api-client', () => ({
    ...api,
    getUserProfile: vi.fn(),
    getUserEventSignups: vi.fn(),
    getUserActivity: vi.fn(),
}));
vi.mock('./use-auth', () => ({
    useAuth: () => ({ user: auth.user }),
    useViewerCacheScope: () => auth.user?.id ?? 'anon',
}));

import {
    useUserHeartedGames,
    useUserHeartedGamesModal,
    useUserSteamLibrary,
    useUserSteamLibraryModal,
    useUserSteamWishlist,
    useUserSteamWishlistModal,
} from './use-user-profile';
import { useTasteProfile } from './use-taste-profile';

function wrapper({ children }: { children: ReactNode }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return createElement(QueryClientProvider, { client }, children);
}

const emptyPage = { data: [], meta: { total: 0, page: 1, limit: 10, hasMore: false } };
const previewHooks = [
    ['useUserHeartedGames', useUserHeartedGames, api.getUserHeartedGames],
    ['useUserSteamLibrary', useUserSteamLibrary, api.getUserSteamLibrary],
    ['useUserSteamWishlist', useUserSteamWishlist, api.getUserSteamWishlist],
] as const;
const modalHooks = [
    ['useUserHeartedGamesModal', useUserHeartedGamesModal, api.getUserHeartedGames],
    ['useUserSteamLibraryModal', useUserSteamLibraryModal, api.getUserSteamLibrary],
    ['useUserSteamWishlistModal', useUserSteamWishlistModal, api.getUserSteamWishlist],
] as const;

beforeEach(() => {
    vi.clearAllMocks();
    auth.user = null;
    for (const fn of Object.values(api)) fn.mockResolvedValue(emptyPage);
});

describe('signed out — no request (the api would answer 401)', () => {
    it.each(previewHooks)('%s stays idle', async (_name, useHook, apiFn) => {
        const { result } = renderHook(() => useHook(7), { wrapper });
        await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
        expect(result.current.isFetching, 'no fetch while signed out').toBe(false);
        expect(result.current.isError, 'no error state while signed out').toBe(false);
        expect(apiFn).not.toHaveBeenCalled();
    });

    it.each(modalHooks)('%s stays idle even when the modal is open', async (_name, useHook, apiFn) => {
        const { result } = renderHook(() => useHook(7, true), { wrapper });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.items, 'no data while signed out').toEqual([]);
        expect(apiFn).not.toHaveBeenCalled();
    });

    it('useTasteProfile stays idle', async () => {
        const { result } = renderHook(() => useTasteProfile(7), { wrapper });
        await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
        expect(result.current.isError).toBe(false);
        expect(api.getTasteProfile).not.toHaveBeenCalled();
    });
});

describe('signed in', () => {
    beforeEach(() => { auth.user = { id: 1 }; });

    it.each(previewHooks)('%s fetches the first preview page', async (_name, useHook, apiFn) => {
        const { result } = renderHook(() => useHook(7), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(apiFn).toHaveBeenCalledWith(7, 1, 10);
    });

    it.each(modalHooks)('%s fetches once the modal opens', async (_name, useHook, apiFn) => {
        renderHook(() => useHook(7, true), { wrapper });
        await waitFor(() => expect(apiFn).toHaveBeenCalledWith(7, 1, 20));
    });

    it('passes a hidden (show_activity off) library through as an empty page', async () => {
        const { result } = renderHook(() => useUserSteamLibrary(7), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(result.current.data?.data).toEqual([]);
        expect(result.current.data?.meta.total).toBe(0);
    });

    it('owner gets their own library data', async () => {
        auth.user = { id: 7 };
        const entry = { gameId: 3, gameName: 'Valheim', coverUrl: null, slug: 'valheim', playtimeSeconds: 3600 };
        api.getUserSteamLibrary.mockResolvedValue({ ...emptyPage, data: [entry], meta: { ...emptyPage.meta, total: 1 } });
        const { result } = renderHook(() => useUserSteamLibrary(7), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(result.current.data?.data).toEqual([entry]);
    });

    it('useTasteProfile fetches', async () => {
        const { result } = renderHook(() => useTasteProfile(7), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(api.getTasteProfile).toHaveBeenCalledWith(7);
    });
});
