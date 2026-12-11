/**
 * Backlog 3380: a mutation that carries a password or a client secret must not
 * stay in the MutationCache once it settles and its form unmounts — the
 * default 5-minute gcTime would keep the plaintext in `state.variables`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const ok = { success: true, message: 'ok' };
const mockFetchApi = vi.fn();
const adminFetchMock = vi.fn();

vi.mock('../lib/api-client', () => ({ fetchApi: (...a: unknown[]) => mockFetchApi(...a) }));
vi.mock('../lib/api/access-token-store', () => ({ setAccessToken: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./admin/admin-fetch', () => ({ adminFetch: (...a: unknown[]) => adminFetchMock(...a) }));
vi.mock('./use-auth', () => ({ getAuthToken: () => 'test-token' }));

import { useOnboarding } from './use-onboarding';
import { useBlizzardSettings } from './admin/use-blizzard-settings';
import { useIgdbSettings } from './admin/use-igdb-settings';

const SECRET = 'plaintext-secret-3380';

/** Run one mutation to success, unmount its hook, and list the cached mutations still holding SECRET. */
async function secretsLeftAfter<T>(useHook: () => T, run: (hook: T) => void): Promise<string[]> {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children);
    const { result, unmount } = renderHook(useHook, { wrapper });
    act(() => { run(result.current); });
    const cache = queryClient.getMutationCache();
    await waitFor(() => expect(cache.getAll().map((m) => m.state.status)).toEqual(['success']));
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return cache.getAll().map((m) => JSON.stringify(m.state.variables)).filter((v) => v.includes(SECRET));
}

describe('secret-carrying mutations are dropped from the MutationCache (backlog 3380)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockFetchApi.mockResolvedValue(ok);
        adminFetchMock.mockResolvedValue(ok);
    });

    it('onboarding changePassword', async () => {
        const left = await secretsLeftAfter(useOnboarding, (h) =>
            h.changePassword.mutate({ currentPassword: 'old', newPassword: SECRET }));
        expect(left).toEqual([]);
    });

    it('onboarding saveIgdbConfig', async () => {
        const left = await secretsLeftAfter(useOnboarding, (h) =>
            h.saveIgdbConfig.mutate({ clientId: 'id', clientSecret: SECRET }));
        expect(left).toEqual([]);
    });

    it('admin updateBlizzard', async () => {
        const left = await secretsLeftAfter(useBlizzardSettings, (h) =>
            h.updateBlizzard.mutate({ clientId: 'id', clientSecret: SECRET }));
        expect(left).toEqual([]);
    });

    it('admin updateIgdb', async () => {
        const left = await secretsLeftAfter(useIgdbSettings, (h) =>
            h.updateIgdb.mutate({ clientId: 'id', clientSecret: SECRET }));
        expect(left).toEqual([]);
    });
});
