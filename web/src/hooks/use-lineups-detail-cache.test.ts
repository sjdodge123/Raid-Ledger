/**
 * ROK-2384: vote, star and nominate write the returned lineup detail into the
 * detail cache and do not refetch it; every other lineup query still refreshes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const mockGetLineupById = vi.fn();
const mockToggleVote = vi.fn();
const mockSetStar = vi.fn();
const mockNominateGame = vi.fn();

vi.mock('../lib/api-client', () => ({
    getLineupById: (...args: unknown[]) => mockGetLineupById(...args),
    toggleVote: (...args: unknown[]) => mockToggleVote(...args),
    setStar: (...args: unknown[]) => mockSetStar(...args),
    nominateGame: (...args: unknown[]) => mockNominateGame(...args),
}));

import { DETAIL_KEY, useLineupDetail, useNominateGame, useSetStar, useToggleVote } from './use-lineups';

const STALE = { id: 1, title: 'before' };
const FRESH = { id: 1, title: 'after the mutation' };
const ACTIVE_KEY = ['lineups', 'active'];

function createWrapper() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    function wrapper({ children }: { children: ReactNode }) {
        return createElement(QueryClientProvider, { client: queryClient }, children);
    }
    return { queryClient, wrapper };
}

type Run = (wrapper: ({ children }: { children: ReactNode }) => ReactNode) => Promise<void>;

const cases: Array<[string, () => void, Run]> = [
    ['useToggleVote', () => mockToggleVote.mockResolvedValue(FRESH), async (wrapper) => {
        const { result } = renderHook(() => useToggleVote(), { wrapper });
        await act(async () => { await result.current.mutateAsync({ lineupId: 1, gameId: 42 }); });
    }],
    ['useSetStar', () => mockSetStar.mockResolvedValue(FRESH), async (wrapper) => {
        const { result } = renderHook(() => useSetStar(), { wrapper });
        await act(async () => { await result.current.mutateAsync({ lineupId: 1, gameId: 42 }); });
    }],
    ['useNominateGame', () => mockNominateGame.mockResolvedValue(FRESH), async (wrapper) => {
        const { result } = renderHook(() => useNominateGame(), { wrapper });
        await act(async () => { await result.current.mutateAsync({ lineupId: 1, body: { gameId: 42 } }); });
    }],
];

describe('lineup mutations reuse the returned detail (ROK-2384)', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it.each(cases)('%s writes the response into the detail cache and leaves it valid', async (_name, arrange, run) => {
        arrange();
        const { queryClient, wrapper } = createWrapper();
        queryClient.setQueryData([...DETAIL_KEY, 1], STALE);
        queryClient.setQueryData(ACTIVE_KEY, []);

        await run(wrapper);

        expect(queryClient.getQueryData([...DETAIL_KEY, 1])).toEqual(FRESH);
        expect(queryClient.getQueryState([...DETAIL_KEY, 1])?.isInvalidated).toBe(false);
        expect(queryClient.getQueryState(ACTIVE_KEY)?.isInvalidated).toBe(true);
    });

    it('does not refetch a mounted lineup detail after a vote', async () => {
        mockGetLineupById.mockResolvedValue(STALE);
        mockToggleVote.mockResolvedValue(FRESH);
        const { wrapper } = createWrapper();
        const detail = renderHook(() => useLineupDetail(1), { wrapper });
        await waitFor(() => expect(detail.result.current.data).toEqual(STALE));

        const vote = renderHook(() => useToggleVote(), { wrapper });
        await act(async () => { await vote.result.current.mutateAsync({ lineupId: 1, gameId: 42 }); });

        await waitFor(() => expect(detail.result.current.data).toEqual(FRESH));
        expect(mockGetLineupById).toHaveBeenCalledTimes(1);
    });
});
