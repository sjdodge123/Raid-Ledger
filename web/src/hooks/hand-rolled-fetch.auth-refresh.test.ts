/**
 * ROK-2424 (backlog L3378): the cron-job and game-discovery hooks used to send
 * a hand-rolled Bearer header through `nativeFetch`, so an expired access token
 * failed the call instead of taking `fetchWithAuth`'s single-flight
 * 401 → refresh → retry path. Each hook must now recover from one 401.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { http, HttpResponse, type JsonBodyType } from 'msw';
import { server } from '../test/mocks/server';
import { AUTH_METHOD_KEY } from '../lib/api/auth-storage-keys';

const authState = vi.hoisted(() => ({ token: null as string | null }));
vi.mock('./use-auth', () => ({
    getAuthToken: () => authState.token,
    useAuth: () => ({ isAuthenticated: true }),
    useViewerCacheScope: () => 1,
}));
vi.mock('../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useCronJobs, useCronJobExecutions } from './use-cron-jobs';
import { useGamesDiscover, useGameDetail, useGameStreams } from './use-games-discover';

const API_BASE = 'http://localhost:3000';
const FRESH = 'fresh-token';

function base64url(obj: Record<string, unknown>): string {
    return btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A well-formed, unexpired JWT the server nevertheless rejects (revoked / rotated secret). */
const REJECTED = `${base64url({ alg: 'HS256' })}.${base64url({ sub: 'u', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

/** `path` answers 401 to any token but the refreshed one; `/auth/refresh` hands that one out. */
function mockExpiredThenRefreshed(method: 'get' | 'post', path: string, payload: JsonBodyType): { refreshes: () => number } {
    let refreshCalls = 0;
    server.use(
        http.post(`${API_BASE}/auth/refresh`, () => {
            refreshCalls += 1;
            authState.token = FRESH;
            return HttpResponse.json({ access_token: FRESH });
        }),
        http[method](`${API_BASE}${path}`, ({ request }) =>
            request.headers.get('authorization') === `Bearer ${FRESH}`
                ? HttpResponse.json(payload)
                : HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })),
    );
    return { refreshes: () => refreshCalls };
}

function wrapper({ children }: { children: ReactNode }): ReactNode {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return createElement(QueryClientProvider, { client }, children);
}

const JOB = { id: 42, name: 'sync-games' };

const QUERY_CASES = [
    ['useCronJobs', '/admin/cron-jobs', [JOB], () => useCronJobs().cronJobs],
    ['useCronJobExecutions', '/admin/cron-jobs/42/executions', [{ id: 1 }], () => useCronJobExecutions(42)],
    ['useGamesDiscover', '/games/discover', { rows: [] }, () => useGamesDiscover()],
    ['useGameDetail', '/games/7', { id: 7 }, () => useGameDetail(7)],
    ['useGameStreams', '/games/7/streams', { streams: [], totalLive: 0 }, () => useGameStreams(7)],
] as const;

describe('hand-rolled hooks recover from an expired token (ROK-2424)', () => {
    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem(AUTH_METHOD_KEY, 'local');
        authState.token = REJECTED;
    });

    it.each(QUERY_CASES)('%s: 401 → refresh → 200 succeeds', async (_name, path, payload, useHook) => {
        const mock = mockExpiredThenRefreshed('get', path, payload);
        const { result } = renderHook(() => useHook(), { wrapper });
        await waitFor(() => expect(result.current.isPending).toBe(false));
        expect(result.current.error, 'an expired token must refresh, not fail the query').toBeNull();
        expect(result.current.data).toEqual(payload);
        expect(mock.refreshes()).toBe(1);
    });

    it('useCronJobs runJob: 401 → refresh → 200 succeeds', async () => {
        const mock = mockExpiredThenRefreshed('post', '/admin/cron-jobs/42/run', JOB);
        server.use(http.get(`${API_BASE}/admin/cron-jobs`, () => HttpResponse.json([JOB])));
        const { result } = renderHook(() => useCronJobs(), { wrapper });
        let outcome: unknown = 'pending';
        await act(async () => {
            outcome = await result.current.runJob.mutateAsync(42).catch((err: unknown) => err);
        });
        expect(outcome, 'an expired token must refresh, not fail the mutation').toEqual(JOB);
        expect(mock.refreshes()).toBeGreaterThanOrEqual(1);
    });
});
