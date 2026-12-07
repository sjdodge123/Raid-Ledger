/**
 * ROK-2398: `/games/:id/pricing` and `/games/:id/streams` answer 401 to an
 * anonymous caller, so a signed-out viewer must not fire either request. With
 * no data the game page renders neither the price block nor the stream embed.
 * A disabled query still serves cached data, so the keys are viewer-scoped:
 * a viewer who signs out stops seeing the price and streams fetched while
 * signed in, even on a path that never drops the query cache.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createElement } from 'react';

const authState = vi.hoisted(() => ({ isAuthenticated: false }));
vi.mock('./use-auth', () => ({
    useAuth: () => authState,
    getAuthToken: () => null,
    useViewerCacheScope: () => (authState.isAuthenticated ? 1 : 'anon'),
}));
vi.mock('../lib/api-client', () => ({
    getGamePricing: vi.fn(() => Promise.resolve({ data: null })),
    getGameActivity: vi.fn(),
    getGameNowPlaying: vi.fn(),
}));
vi.mock('../lib/api/native-fetch', () => ({
    nativeFetch: vi.fn(() =>
        Promise.resolve({ ok: true, json: () => Promise.resolve({ streams: [], totalLive: 0 }) }),
    ),
}));

import { useGamePricing, useGameStreams } from './use-games-discover';
import { getGamePricing } from '../lib/api-client';
import { nativeFetch } from '../lib/api/native-fetch';

function wrapper({ children }: { children: ReactNode }): ReactNode {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return createElement(QueryClientProvider, { client }, children);
}

function renderBoth() {
    return {
        pricing: renderHook(() => useGamePricing(7, true), { wrapper }),
        streams: renderHook(() => useGameStreams(7), { wrapper }),
    };
}

describe('ROK-2398 game pricing/streams hooks — signed-in only', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('fires neither request and holds no data when signed out', async () => {
        authState.isAuthenticated = false;
        const { pricing, streams } = renderBoth();
        await new Promise((r) => setTimeout(r, 0));
        expect(vi.mocked(getGamePricing)).not.toHaveBeenCalled();
        expect(vi.mocked(nativeFetch)).not.toHaveBeenCalled();
        expect(pricing.result.current.data).toBeUndefined();
        expect(streams.result.current.data).toBeUndefined();
    });

    it('fires both requests when signed in', async () => {
        authState.isAuthenticated = true;
        renderBoth();
        await waitFor(() => expect(vi.mocked(getGamePricing)).toHaveBeenCalledWith(7));
        await waitFor(() => expect(vi.mocked(nativeFetch)).toHaveBeenCalledTimes(1));
    });

    it('stops serving the cached price and streams once the viewer signs out', async () => {
        authState.isAuthenticated = true;
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const shared = ({ children }: { children: ReactNode }): ReactNode =>
            createElement(QueryClientProvider, { client }, children);
        const pricing = renderHook(() => useGamePricing(7, true), { wrapper: shared });
        const streams = renderHook(() => useGameStreams(7), { wrapper: shared });
        await waitFor(() => expect(pricing.result.current.data).toEqual({ data: null }));
        await waitFor(() => expect(streams.result.current.data).toEqual({ streams: [], totalLive: 0 }));

        authState.isAuthenticated = false;
        pricing.rerender();
        streams.rerender();
        expect(pricing.result.current.data, 'a signed-out viewer must not keep the cached price').toBeUndefined();
        expect(streams.result.current.data, 'a signed-out viewer must not keep the cached streams').toBeUndefined();
    });
});
