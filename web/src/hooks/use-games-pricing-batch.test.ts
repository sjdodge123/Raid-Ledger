/**
 * Unit tests for useGamesPricingBatch hook (ROK-800).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createElement } from 'react';
import { useGamesPricingBatch } from './use-games-pricing-batch';

// Mock the API module
vi.mock('../lib/api-client', () => ({
    getGamePricingBatch: vi.fn(),
}));

import { getGamePricingBatch } from '../lib/api-client';

// ROK-2398: the hook only fetches for a signed-in viewer.
const authState = vi.hoisted(() => ({ isAuthenticated: true }));
vi.mock('./use-auth', () => ({ useAuth: () => authState }));

const mockGetBatch = vi.mocked(getGamePricingBatch);

function createWrapper(): ({ children }: { children: ReactNode }) => ReactNode {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    return ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children);
}

/** One client across unmount/remount; gcTime Infinity keeps the query cached (ROK-2384). */
function sharedClientWrapper(): ({ children }: { children: ReactNode }) => ReactNode {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    return ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children);
}

describe('useGamesPricingBatch', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        authState.isAuthenticated = true;
    });

    it('fires no request and returns an empty map when signed out (ROK-2398)', async () => {
        authState.isAuthenticated = false;
        const { result } = renderHook(() => useGamesPricingBatch([1, 2]), {
            wrapper: createWrapper(),
        });

        await new Promise((r) => setTimeout(r, 0));
        expect(mockGetBatch).not.toHaveBeenCalled();
        expect(result.current.size).toBe(0);
    });

    it('returns empty map when no game IDs provided', () => {
        const { result } = renderHook(() => useGamesPricingBatch([]), {
            wrapper: createWrapper(),
        });

        expect(result.current.size).toBe(0);
        expect(mockGetBatch).not.toHaveBeenCalled();
    });

    it('fetches pricing for provided game IDs', async () => {
        mockGetBatch.mockResolvedValueOnce({
            data: {
                '1': {
                    currentBest: {
                        shop: 'Steam',
                        url: 'https://steam.com',
                        price: 29.99,
                        regularPrice: 59.99,
                        discount: 50,
                    },
                    stores: [],
                    historyLow: null,
                    dealQuality: 'modest',
                    currency: 'USD',
                    itadUrl: null,
                },
                '2': null,
            },
        });

        const { result } = renderHook(() => useGamesPricingBatch([1, 2]), {
            wrapper: createWrapper(),
        });

        await waitFor(() => {
            expect(result.current.size).toBe(2);
        });

        expect(result.current.get(1)).toMatchObject({
            currentBest: expect.objectContaining({ shop: 'Steam' }),
        });
        expect(result.current.get(2)).toBeNull();
    });

    it('deduplicates and sorts IDs for stable query key', async () => {
        mockGetBatch.mockResolvedValueOnce({ data: {} });

        renderHook(() => useGamesPricingBatch([3, 1, 3, 2, 1]), {
            wrapper: createWrapper(),
        });

        await waitFor(() => {
            expect(mockGetBatch).toHaveBeenCalledWith([1, 2, 3]);
        });
    });

    it('filters out non-positive IDs', async () => {
        mockGetBatch.mockResolvedValueOnce({ data: {} });

        renderHook(() => useGamesPricingBatch([0, -1, 5]), {
            wrapper: createWrapper(),
        });

        await waitFor(() => {
            expect(mockGetBatch).toHaveBeenCalledWith([5]);
        });
    });

    it('chunks IDs into batches of 100', async () => {
        const ids = Array.from({ length: 150 }, (_, i) => i + 1);
        const chunk1 = ids.slice(0, 100);
        const chunk2 = ids.slice(100);

        mockGetBatch
            .mockResolvedValueOnce({ data: Object.fromEntries(chunk1.map(id => [String(id), null])) })
            .mockResolvedValueOnce({ data: Object.fromEntries(chunk2.map(id => [String(id), null])) });

        const { result } = renderHook(() => useGamesPricingBatch(ids), {
            wrapper: createWrapper(),
        });

        await waitFor(() => {
            expect(result.current.size).toBe(150);
        });

        expect(mockGetBatch).toHaveBeenCalledTimes(2);
        expect(mockGetBatch).toHaveBeenCalledWith(chunk1);
        expect(mockGetBatch).toHaveBeenCalledWith(chunk2);
    });

    // ─── ROK-1047: refetch when nulls present ────────────────────────────────

    it('refetches every 60s while response contains nulls (ROK-1047)', async () => {
        vi.useFakeTimers();
        try {
            // First fetch returns nulls — should schedule a refetch.
            mockGetBatch.mockResolvedValueOnce({ data: { '1': null } });
            // Second fetch (after polling tick) returns real data — should stop.
            mockGetBatch.mockResolvedValueOnce({
                data: {
                    '1': {
                        currentBest: {
                            shop: 'Steam',
                            url: 'https://steam.com',
                            price: 9.99,
                            regularPrice: 19.99,
                            discount: 50,
                        },
                        stores: [],
                        historyLow: null,
                        dealQuality: 'modest',
                        currency: 'USD',
                        itadUrl: null,
                    },
                },
            });

            renderHook(() => useGamesPricingBatch([1]), {
                wrapper: createWrapper(),
            });

            // Wait for the first fetch to land.
            await vi.waitFor(() => {
                expect(mockGetBatch).toHaveBeenCalledTimes(1);
            });

            // Advance 60s — refetchInterval fires because data contained a null.
            await vi.advanceTimersByTimeAsync(60_000);

            await vi.waitFor(() => {
                expect(mockGetBatch).toHaveBeenCalledTimes(2);
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not refetch when all entries are non-null (ROK-1047)', async () => {
        vi.useFakeTimers();
        try {
            mockGetBatch.mockResolvedValueOnce({
                data: {
                    '1': {
                        currentBest: {
                            shop: 'Steam',
                            url: 'https://steam.com',
                            price: 9.99,
                            regularPrice: 19.99,
                            discount: 50,
                        },
                        stores: [],
                        historyLow: null,
                        dealQuality: 'modest',
                        currency: 'USD',
                        itadUrl: null,
                    },
                },
            });

            renderHook(() => useGamesPricingBatch([1]), {
                wrapper: createWrapper(),
            });

            await vi.waitFor(() => {
                expect(mockGetBatch).toHaveBeenCalledTimes(1);
            });

            // Advance 5 minutes — no extra fetches because no nulls.
            await vi.advanceTimersByTimeAsync(5 * 60_000);

            expect(mockGetBatch).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('stops polling after 5 refetches while prices stay null (ROK-2384)', async () => {
        vi.useFakeTimers();
        try {
            mockGetBatch.mockResolvedValue({ data: { '1': null } });
            renderHook(() => useGamesPricingBatch([1]), { wrapper: createWrapper() });
            await vi.waitFor(() => {
                expect(mockGetBatch).toHaveBeenCalledTimes(1);
            });

            // Six 60s ticks: five refetches land (1 + MAX_POLLS = 6), the sixth tick adds nothing.
            for (let tick = 0; tick < 6; tick++) await vi.advanceTimersByTimeAsync(60_000);
            expect(mockGetBatch).toHaveBeenCalledTimes(6);

            await vi.advanceTimersByTimeAsync(3 * 60_000);
            expect(mockGetBatch).toHaveBeenCalledTimes(6);
        } finally {
            vi.useRealTimers();
        }
    });

    describe('remount staleness (ROK-2384)', () => {
        it('refetches once on a remount after 5 min when prices are still pending, without polling again', async () => {
            vi.useFakeTimers();
            try {
                mockGetBatch.mockResolvedValue({ data: { '1': null } });
                const wrapper = sharedClientWrapper();
                const first = renderHook(() => useGamesPricingBatch([1]), { wrapper });
                await vi.waitFor(() => {
                    expect(mockGetBatch).toHaveBeenCalledTimes(1);
                });
                for (let tick = 0; tick < 6; tick++) await vi.advanceTimersByTimeAsync(60_000);
                expect(mockGetBatch).toHaveBeenCalledTimes(6);
                first.unmount();

                // Last fetch was at 5 min; remount at 11+ min is past PENDING_STALE_MS.
                await vi.advanceTimersByTimeAsync(6 * 60_000);
                renderHook(() => useGamesPricingBatch([1]), { wrapper });
                await vi.waitFor(() => {
                    expect(mockGetBatch).toHaveBeenCalledTimes(7);
                });

                await vi.advanceTimersByTimeAsync(3 * 60_000);
                expect(mockGetBatch).toHaveBeenCalledTimes(7);
            } finally {
                vi.useRealTimers();
            }
        });

        it('does not refetch on a remount after 5 min when every price is filled in', async () => {
            vi.useFakeTimers();
            try {
                mockGetBatch.mockResolvedValue({
                    data: {
                        '1': {
                            currentBest: null,
                            stores: [],
                            historyLow: null,
                            dealQuality: null,
                            currency: 'USD',
                            itadUrl: null,
                        },
                    },
                });
                const wrapper = sharedClientWrapper();
                const first = renderHook(() => useGamesPricingBatch([1]), { wrapper });
                await vi.waitFor(() => {
                    expect(mockGetBatch).toHaveBeenCalledTimes(1);
                });
                first.unmount();

                await vi.advanceTimersByTimeAsync(6 * 60_000);
                const second = renderHook(() => useGamesPricingBatch([1]), { wrapper });
                await vi.waitFor(() => {
                    expect(second.result.current.size).toBe(1);
                });
                await vi.advanceTimersByTimeAsync(60_000);
                expect(mockGetBatch).toHaveBeenCalledTimes(1);
            } finally {
                vi.useRealTimers();
            }
        });
    });
});
