import { describe, it, expect, vi, beforeEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { z } from 'zod';

import { server } from '../../test/mocks/server';
import { at } from '../../test/defined';
import { fetchApi, fetchWithAuth, SchemaValidationError } from './fetch-api';
import { resetVersionSkewNoticeForTests } from './schema-skew';
import { AUTH_METHOD_KEY } from './auth-storage-keys';
import { errorBodyOf, httpStatusOf, isConflictError } from './api-error';
import { setAccessToken, getAccessToken } from './access-token-store';

const captureExceptionMock = vi.fn();
const addBreadcrumbMock = vi.fn();
const captureMessageMock = vi.fn();
const toastInfoMock = vi.fn();

// Mutable stored access token so tests can exercise the ROK-1409 pre-flight
// staleness gate (fresh vs expired) against a controllable getAuthToken().
const authState = vi.hoisted(() => ({ token: null as string | null }));

vi.mock('../../sentry', () => ({
    Sentry: {
        captureException: (...args: unknown[]) => captureExceptionMock(...args),
        addBreadcrumb: (...args: unknown[]) => addBreadcrumbMock(...args),
        captureMessage: (...args: unknown[]) => captureMessageMock(...args),
    },
}));

vi.mock('sonner', () => ({
    toast: { info: (...args: unknown[]) => toastInfoMock(...args) },
}));

vi.mock('../../hooks/use-auth', () => ({
    getAuthToken: () => authState.token,
}));

const API_BASE = 'http://localhost:3000';

/** Encode an object as a base64url JWT segment (no padding). */
function base64url(obj: Record<string, unknown>): string {
    return btoa(JSON.stringify(obj))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

/** Build a JWT whose exp is `offsetSeconds` from now. */
function tokenExpiringIn(offsetSeconds: number): string {
    const exp = Math.floor(Date.now() / 1000) + offsetSeconds;
    return `${base64url({ alg: 'HS256' })}.${base64url({ sub: 'u', exp })}.sig`;
}

const FRESH_TOKEN = tokenExpiringIn(3600);
const EXPIRED_TOKEN = tokenExpiringIn(-60);
const RENEWED_IMPERSONATION = 'renewed-impersonation-token';

const FixtureSchema = z.object({
    id: z.number(),
    status: z.enum(['signed_up', 'tentative', 'declined']),
});

describe('fetchApi — schema validation boundary (ROK-1237)', () => {
    beforeEach(() => {
        captureExceptionMock.mockClear();
    });

    it('returns parsed data on schema match', async () => {
        server.use(
            http.get(`${API_BASE}/fixture`, () =>
                HttpResponse.json({ id: 1, status: 'signed_up' }),
            ),
        );
        const result = await fetchApi('/fixture', {}, FixtureSchema);
        expect(result).toEqual({ id: 1, status: 'signed_up' });
        expect(captureExceptionMock).not.toHaveBeenCalled();
    });

    it('throws SchemaValidationError when the payload does not match', async () => {
        server.use(
            http.get(`${API_BASE}/fixture`, () =>
                HttpResponse.json({ id: 1, status: 'departed' }),
            ),
        );
        await expect(fetchApi('/fixture', {}, FixtureSchema)).rejects.toBeInstanceOf(
            SchemaValidationError,
        );
    });

    it('uses a stable user-facing message that does not include the issue array', async () => {
        server.use(
            http.get(`${API_BASE}/fixture`, () =>
                HttpResponse.json({ id: 'oops', status: 'gibberish' }),
            ),
        );
        let caught: Error | null = null;
        try {
            await fetchApi('/fixture', {}, FixtureSchema);
        } catch (err) {
            caught = err as Error;
        }
        expect(caught).toBeInstanceOf(SchemaValidationError);
        expect(caught?.message).toBe('We received an unexpected response from the server.');
        // The Zod issue codes/paths must NEVER be on the visible message.
        expect(caught?.message).not.toMatch(/invalid_enum_value/);
        expect(caught?.message).not.toMatch(/invalid_type/);
        expect(caught?.message).not.toMatch(/\[\s*\{/);
    });

    it('captures the raw issue array in Sentry extras, not on the message', async () => {
        server.use(
            http.get(`${API_BASE}/fixture`, () =>
                HttpResponse.json({ id: 1, status: 'departed' }),
            ),
        );
        await expect(fetchApi('/fixture', {}, FixtureSchema)).rejects.toBeInstanceOf(
            SchemaValidationError,
        );
        expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        const [err, ctx] = at(captureExceptionMock.mock.calls, 0);
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toBe('Response schema validation failed');
        const extra = (ctx as { extra: { endpoint: string; issues: unknown[] } }).extra;
        expect(extra.endpoint).toBe('/fixture');
        expect(Array.isArray(extra.issues)).toBe(true);
        expect(extra.issues.length).toBeGreaterThan(0);
    });
});

const NestedStrictSchema = z
    .object({
        id: z.number(),
        guild: z.object({ name: z.string() }).strict(),
    })
    .strict();

describe('fetchApi — version skew tolerance (ROK-2116)', () => {
    beforeEach(() => {
        captureExceptionMock.mockClear();
        addBreadcrumbMock.mockClear();
        captureMessageMock.mockClear();
        toastInfoMock.mockClear();
        resetVersionSkewNoticeForTests();
    });

    it('resolves with the parsed data when the only issues are keys this bundle does not know, and notices once', async () => {
        server.use(
            http.get(`${API_BASE}/guilds/mine`, () =>
                HttpResponse.json({ id: 7, crest: 'x.png', guild: { name: 'Ledger', motd: 'hi' } }),
            ),
        );
        await expect(fetchApi('/guilds/mine', {}, NestedStrictSchema)).resolves.toEqual({
            id: 7,
            guild: { name: 'Ledger' },
        });
        await expect(fetchApi('/guilds/mine', {}, NestedStrictSchema)).resolves.toEqual({
            id: 7,
            guild: { name: 'Ledger' },
        });
        expect(captureExceptionMock).not.toHaveBeenCalled();
        expect(addBreadcrumbMock).toHaveBeenCalledWith(
            expect.objectContaining({
                category: 'schema-skew',
                level: 'warning',
                data: expect.objectContaining({ endpoint: '/guilds/mine' }),
            }),
        );
        expect(toastInfoMock).toHaveBeenCalledTimes(1);
        expect(captureMessageMock).toHaveBeenCalledTimes(1);
        expect(captureMessageMock).toHaveBeenCalledWith(
            'Response carried fields this bundle does not know',
            expect.objectContaining({
                level: 'warning',
                extra: { endpoint: '/guilds/mine', keys: ['crest', 'guild.motd'] },
            }),
        );
        const [message, opts] = at(toastInfoMock.mock.calls, 0);
        expect(message).toBe('A new version of Raid Ledger is available.');
        expect((opts as { action: { label: string } }).action.label).toBe('Reload');
    });

    it('still throws SchemaValidationError and reports to Sentry when a real shape error rides along', async () => {
        server.use(
            http.get(`${API_BASE}/guilds/mine`, () =>
                HttpResponse.json({ id: 'seven', crest: 'x.png', guild: { name: 'Ledger' } }),
            ),
        );
        await expect(fetchApi('/guilds/mine', {}, NestedStrictSchema)).rejects.toBeInstanceOf(
            SchemaValidationError,
        );
        expect(captureExceptionMock).toHaveBeenCalledTimes(1);
        expect(toastInfoMock).not.toHaveBeenCalled();
        expect(captureMessageMock).not.toHaveBeenCalled();
    });
});

describe('fetchApi — error status (ROK-1721)', () => {
    it('carries the HTTP status on the thrown error so a caller can handle a 409 inline', async () => {
        server.use(
            http.post(`${API_BASE}/claim`, () =>
                HttpResponse.json({ message: 'Ana Forever (US) is already claimed by another player' }, { status: 409 }),
            ),
        );
        const err: unknown = await fetchApi('/claim', { method: 'POST' }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toBe('Ana Forever (US) is already claimed by another player');
        expect(httpStatusOf(err)).toBe(409);
        expect(isConflictError(err)).toBe(true);
        expect(Object.keys(err as object), 'status stays non-enumerable').not.toContain('status');
    });

    it('ROK-1766: carries the error body (code + channelId) non-enumerably', async () => {
        server.use(
            http.post(`${API_BASE}/bind`, () =>
                HttpResponse.json({ message: 'taken', code: 'BINDING_QP_GAME_TAKEN', channelId: 'c-1' }, { status: 409 }),
            ),
        );
        const err: unknown = await fetchApi('/bind', { method: 'POST' }).catch((e: unknown) => e);
        expect(errorBodyOf(err)).toMatchObject({ code: 'BINDING_QP_GAME_TAKEN', channelId: 'c-1' });
        expect(Object.keys(err as object), 'body stays non-enumerable').not.toContain('body');
    });
});

describe('fetchWithAuth — ROK-1367 transparent on-401 refresh', () => {
    beforeEach(() => {
        localStorage.clear();
        // Prior-session marker gates the refresh probe (fetchWithAuth).
        localStorage.setItem(AUTH_METHOD_KEY, 'discord');
        // A fresh token means the ROK-1409 pre-flight gate does NOT fire, so
        // these reactive-path assertions isolate the on-401 behaviour.
        authState.token = FRESH_TOKEN;
    });

    it('refreshes once and retries the request on a 401, then returns data', async () => {
        let dataCalls = 0;
        let refreshCalls = 0;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                return HttpResponse.json({ access_token: 'fresh-token' });
            }),
            http.get(`${API_BASE}/thing`, () => {
                dataCalls += 1;
                if (dataCalls === 1) return new HttpResponse(null, { status: 401 });
                return HttpResponse.json({ ok: true });
            }),
        );

        const result = await fetchApi<{ ok: boolean }>('/thing');

        expect(result).toEqual({ ok: true });
        expect(refreshCalls).toBe(1);
        expect(dataCalls).toBe(2);
        expect(getAccessToken()).toBe('fresh-token');
    });

    it('returns the raw 401 (no retry) when refresh itself fails', async () => {
        let dataCalls = 0;
        let refreshCalls = 0;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                return new HttpResponse(null, { status: 401 });
            }),
            http.get(`${API_BASE}/thing`, () => {
                dataCalls += 1;
                return new HttpResponse(null, { status: 401 });
            }),
        );

        const response = await fetchWithAuth('/thing');

        expect(response.status).toBe(401);
        // Refresh WAS attempted (once) but failed — so no retry fired.
        expect(refreshCalls).toBe(1);
        expect(dataCalls).toBe(1);
    });
});

describe('fetchWithAuth — ROK-1409 pre-flight staleness gate', () => {
    beforeEach(() => {
        localStorage.clear();
        authState.token = null;
    });

    it('refreshes ONCE up front for an expired token and sends the fresh token, zero 401 cycles', async () => {
        localStorage.setItem(AUTH_METHOD_KEY, 'discord');
        authState.token = EXPIRED_TOKEN;
        let dataCalls = 0;
        let refreshCalls = 0;
        let firstAuthHeader: string | null = null;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                // The pre-flight refresh must complete BEFORE the first data
                // request goes out.
                expect(dataCalls).toBe(0);
                authState.token = 'fresh-token';
                return HttpResponse.json({ access_token: 'fresh-token' });
            }),
            http.get(`${API_BASE}/thing`, ({ request }) => {
                dataCalls += 1;
                firstAuthHeader ??= request.headers.get('authorization');
                return HttpResponse.json({ ok: true });
            }),
        );

        const result = await fetchApi<{ ok: boolean }>('/thing');

        expect(result).toEqual({ ok: true });
        expect(refreshCalls).toBe(1);
        // No 401 → exactly one data request, carrying the freshly-minted token.
        expect(dataCalls).toBe(1);
        expect(firstAuthHeader).toBe('Bearer fresh-token');
    });

    it('does NOT pre-flight refresh for a still-fresh token', async () => {
        localStorage.setItem(AUTH_METHOD_KEY, 'discord');
        authState.token = FRESH_TOKEN;
        let dataCalls = 0;
        let refreshCalls = 0;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                return HttpResponse.json({ access_token: 'nope' });
            }),
            http.get(`${API_BASE}/thing`, () => {
                dataCalls += 1;
                return HttpResponse.json({ ok: true });
            }),
        );

        await fetchApi('/thing');

        expect(refreshCalls).toBe(0);
        expect(dataCalls).toBe(1);
    });

    it('ROK-1754 D1: pre-flight refreshes while impersonating too (the server renews the impersonation)', async () => {
        localStorage.setItem(AUTH_METHOD_KEY, 'discord');
        authState.token = EXPIRED_TOKEN;
        let dataCalls = 0;
        let refreshCalls = 0;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                authState.token = RENEWED_IMPERSONATION;
                return HttpResponse.json({ access_token: RENEWED_IMPERSONATION });
            }),
            http.get(`${API_BASE}/thing`, ({ request }) => {
                dataCalls += 1;
                return HttpResponse.json({
                    header: request.headers.get('authorization'),
                });
            }),
        );

        const result = await fetchApi<{ header: string }>('/thing');

        expect(refreshCalls).toBe(1);
        expect(dataCalls).toBe(1);
        expect(result.header).toBe(`Bearer ${RENEWED_IMPERSONATION}`);
    });

    it('does NOT pre-flight for an anonymous visitor (no auth method) even with a stale token', async () => {
        // No AUTH_METHOD_KEY set.
        authState.token = EXPIRED_TOKEN;
        let refreshCalls = 0;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                return HttpResponse.json({ access_token: 'nope' });
            }),
            http.get(`${API_BASE}/thing`, () => HttpResponse.json({ ok: true })),
        );

        await fetchApi('/thing');

        expect(refreshCalls).toBe(0);
    });
});

describe('fetchWithAuth — ROK-1753 deactivated session is terminal', () => {
    beforeEach(() => {
        localStorage.clear();
        authState.token = null;
    });

    it('a 401 USER_DEACTIVATED does NOT refresh or retry, and ends the shared session', async () => {
        localStorage.setItem(AUTH_METHOD_KEY, 'discord');
        setAccessToken(FRESH_TOKEN);
        authState.token = FRESH_TOKEN;
        let dataCalls = 0;
        let refreshCalls = 0;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                return HttpResponse.json({ access_token: 'should-not-mint' });
            }),
            http.get(`${API_BASE}/thing`, () => {
                dataCalls += 1;
                return HttpResponse.json({ code: 'USER_DEACTIVATED', message: 'Account deactivated' }, { status: 401 });
            }),
        );

        const settled = vi.fn();
        fetchApi('/thing').then(settled, settled);

        await vi.waitFor(() => expect(localStorage.getItem(AUTH_METHOD_KEY)).toBeNull());
        // Give a would-be rejection every chance to land (body parse + throw).
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(refreshCalls).toBe(0);
        expect(dataCalls).toBe(1);
        expect(getAccessToken()).toBeNull();
        // Never settles while the /login redirect lands, so no caller onError
        // toast flashes over the deactivated notice.
        expect(settled).not.toHaveBeenCalled();
    });
});


describe('fetchWithAuth — ROK-1754 §3.6 native fetch captured at module init', () => {
    beforeEach(() => {
        localStorage.clear();
        authState.token = FRESH_TOKEN;
    });

    it('a window.fetch patched AFTER import never sees the request or its Authorization header', async () => {
        let seenAuth: string | null = null;
        server.use(
            http.get(`${API_BASE}/hardened`, ({ request }) => {
                seenAuth = request.headers.get('Authorization');
                return HttpResponse.json({ ok: true });
            }),
        );
        // Stands in for a third-party script (Wowhead tooltips.js) that wraps
        // fetch after our entry has loaded.
        const patched = vi.fn(async () => new Response('{}', { status: 200 }));
        vi.stubGlobal('fetch', patched);
        try {
            const response = await fetchWithAuth('/hardened');

            expect(patched, 'a post-import window.fetch patch received fetchWithAuth\'s request').not.toHaveBeenCalled();
            expect(response.status).toBe(200);
            expect(seenAuth).toBe(`Bearer ${FRESH_TOKEN}`);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe('fetchWithAuth — keepalive skips the pre-flight refresh (backlog 3962)', () => {
    beforeEach(() => {
        localStorage.clear();
        authState.token = null;
    });

    it('sends a keepalive request at once with the held token, no refresh first', async () => {
        localStorage.setItem(AUTH_METHOD_KEY, 'discord');
        authState.token = EXPIRED_TOKEN;
        let refreshCalls = 0;
        let authHeader: string | null = null;
        server.use(
            http.post(`${API_BASE}/auth/refresh`, () => {
                refreshCalls += 1;
                return HttpResponse.json({ access_token: 'fresh-token' });
            }),
            http.post(`${API_BASE}/flush`, ({ request }) => {
                authHeader = request.headers.get('authorization');
                return HttpResponse.json({ ok: true });
            }),
        );

        const res = await fetchWithAuth('/flush', { method: 'POST', keepalive: true, body: '{}' });

        expect(res.status).toBe(200);
        expect(refreshCalls, 'a keepalive flush must not wait on a pre-flight refresh').toBe(0);
        expect(authHeader).toBe(`Bearer ${EXPIRED_TOKEN}`);
    });
});
