/**
 * ROK-1893 P3 (Codex P2) — the hub's Open polls list must drop a poll once it
 * stops being open. Cancel, complete and lock-in all invalidate the hub polls
 * key, so a mounted list refetches instead of serving the five-minute cache.
 * ROK-2465: the same goes for the site-wide list and the event page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { createTestQueryClient } from '../../../test/render-helpers';
import { useHubPolls } from './hub-polls-api';
import { useCancelSchedulePoll, useCreateEventFromSlot, useSuggestSlot, useToggleScheduleVote } from '../../../hooks/use-scheduling';
import { useCancelEvent, useCancelSeries, useDeleteEvent, useDeleteSeries } from '../../../hooks/use-events';
import { useAbortLineup, useTransitionLineupStatus } from '../../../hooks/use-lineups';

const fetchApiMock = vi.fn();
const cancelMock = vi.fn();
const fromSlotMock = vi.fn();

vi.mock('../../../lib/api/fetch-api', () => ({
    fetchApi: (...args: unknown[]) => fetchApiMock(...args),
}));

vi.mock('../../../lib/api-client', () => ({
    getSchedulePoll: vi.fn(),
    toggleScheduleVote: vi.fn(),
    suggestSlot: vi.fn(),
    createEventFromSlot: (...args: unknown[]) => fromSlotMock(...args),
    retractAllVotes: vi.fn(),
    getMatchAvailability: vi.fn(),
    getSchedulingBanner: vi.fn(),
    getOtherPolls: vi.fn(),
    cancelSchedulePoll: (...args: unknown[]) => cancelMock(...args),
    remindVoters: vi.fn(),
    addPollMembers: vi.fn(),
    abortLineup: vi.fn().mockResolvedValue({}),
    transitionLineupStatus: vi.fn().mockResolvedValue({}),
    cancelEvent: vi.fn().mockResolvedValue({}),
    deleteEvent: vi.fn().mockResolvedValue(undefined),
    cancelSeries: vi.fn().mockResolvedValue(undefined),
    deleteSeries: vi.fn().mockResolvedValue(undefined),
}));

/** Mount the hub list and a mutation hook on one client (the list's cache is warm). */
function setup<T>(mutationHook: () => T) {
    const queryClient = createTestQueryClient();
    // The app default: a list stays fresh for five minutes.
    queryClient.setDefaultOptions({ queries: { staleTime: 5 * 60_000, retry: false } });
    function wrapper({ children }: { children: ReactNode }) {
        return createElement(QueryClientProvider, { client: queryClient }, children);
    }
    return renderHook(() => ({ polls: useHubPolls(5), mutation: mutationHook() }), { wrapper });
}

describe('hub polls list after a poll stops being open', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        fetchApiMock.mockResolvedValueOnce([{ matchId: 9 }]).mockResolvedValue([]);
        cancelMock.mockResolvedValue({ ok: true });
        fromSlotMock.mockResolvedValue({ eventId: 77 });
    });

    it('a cancel removes the poll from the open list', async () => {
        const { result } = setup(() => useCancelSchedulePoll());
        await waitFor(() => expect(result.current.polls.data).toEqual([{ matchId: 9 }]));
        await act(async () => {
            await result.current.mutation.mutateAsync({ lineupId: 1, matchId: 9 });
        });
        await waitFor(() => expect(result.current.polls.data).toEqual([]));
    });

    it('a lock-in from a slot removes the poll from the open list', async () => {
        const { result } = setup(() => useCreateEventFromSlot());
        await waitFor(() => expect(result.current.polls.data).toEqual([{ matchId: 9 }]));
        await act(async () => {
            await result.current.mutation.mutateAsync({ lineupId: 1, matchId: 9, slotId: 3 });
        });
        await waitFor(() => expect(result.current.polls.data).toEqual([]));
    });
});

describe('site-wide poll list and event page after a reschedule poll ends (ROK-2465)', () => {
    const EVENT_DETAIL = ['events', 9, 'detail'];
    const SITE_WIDE_POLLS = ['standalone-polls', 'active'];

    /** Run a mutation with both caches warm; returns which keys it marked stale. */
    async function staleAfter<T>(useMutationHook: () => T, run: (mutation: T) => Promise<unknown>) {
        const queryClient = createTestQueryClient();
        queryClient.setQueryData(EVENT_DETAIL, { event: { id: 9 } });
        queryClient.setQueryData(SITE_WIDE_POLLS, [{ matchId: 9 }]);
        const wrapper = ({ children }: { children: ReactNode }) =>
            createElement(QueryClientProvider, { client: queryClient }, children);
        const { result } = renderHook(useMutationHook, { wrapper });
        await act(async () => { await run(result.current); });
        const isStale = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;
        return { eventDetail: isStale(EVENT_DETAIL), siteWidePolls: isStale(SITE_WIDE_POLLS) };
    }

    beforeEach(() => { cancelMock.mockResolvedValue({ ok: true }); });

    it('cancelling the poll refreshes the event page', async () => {
        const stale = await staleAfter(() => useCancelSchedulePoll(), (m) => m.mutateAsync({ lineupId: 1, matchId: 9 }));
        expect(stale.eventDetail, 'event detail is refetched, so the banner goes').toBe(true);
    });

    it('cancelling the poll refreshes the site-wide list', async () => {
        const stale = await staleAfter(() => useCancelSchedulePoll(), (m) => m.mutateAsync({ lineupId: 1, matchId: 9 }));
        expect(stale.siteWidePolls, 'site-wide poll list is refetched, so the pill goes').toBe(true);
    });

    it.each([
        ['cancelling the event', () => staleAfter(() => useCancelEvent(9), (m) => m.mutateAsync(undefined))],
        ['deleting the event', () => staleAfter(() => useDeleteEvent(9), (m) => m.mutateAsync())],
        ['cancelling the series', () => staleAfter(() => useCancelSeries(9), (m) => m.mutateAsync({ scope: 'this' }))],
        ['deleting the series', () => staleAfter(() => useDeleteSeries(9), (m) => m.mutateAsync('this'))],
    ])('%s refreshes the site-wide list', async (_label, run) => {
        expect((await run()).siteWidePolls, 'site-wide poll list is refetched').toBe(true);
    });

    it.each([
        ['aborting', () => staleAfter(() => useAbortLineup(), (m) => m.mutateAsync({ lineupId: 1, body: {} }))],
        ['archiving', () => staleAfter(() => useTransitionLineupStatus(), (m) => m.mutateAsync({ lineupId: 1, body: { status: 'archived' } }))],
    ])("%s the poll's lineup refreshes the event page and the site-wide list", async (_label, run) => {
        expect(await run()).toEqual({ eventDetail: true, siteWidePolls: true });
    });

    // A first vote or suggestion enrols the viewer as a match member, which is
    // what lists a hub poll on their Events banner (Codex P2).
    it.each([
        ['voting', () => staleAfter(() => useToggleScheduleVote(), (m) => m.mutateAsync({ lineupId: 1, matchId: 9, slotId: 3 }))],
        ['suggesting a time', () => staleAfter(() => useSuggestSlot(), (m) => m.mutateAsync({ lineupId: 1, matchId: 9, proposedTime: '2027-01-05T20:00:00.000Z' }))],
    ])('%s on a poll refreshes the site-wide list', async (_label, run) => {
        expect((await run()).siteWidePolls, 'site-wide poll list is refetched, so a newly joined hub poll shows').toBe(true);
    });
});
