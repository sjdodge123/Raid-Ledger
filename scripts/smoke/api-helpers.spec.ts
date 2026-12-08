/**
 * Unit tests for getAdminToken() — ROK-1085.
 *
 * Verifies the token-on-disk behavior shipped in PR #667:
 *   1. When scripts/.auth/admin-token.json exists, getAdminToken() reads it
 *      synchronously and does NOT call POST /auth/local.
 *   2. When the file is missing, it falls back to the existing /auth/local
 *      retry path.
 *   3. The module-level cache prevents repeat reads / fetches on subsequent
 *      calls within the same worker process.
 *   4. ROK-1149: tokens whose `issued_at` is older than the 50-min TTL are
 *      treated as missing and fall back to live login.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// fs/promises mocks — declared at module-eval time (vi.mock is hoisted).
const mockReadFile = vi.fn();
vi.mock('node:fs/promises', () => ({
    readFile: (...args: unknown[]) => mockReadFile(...args),
    default: {
        readFile: (...args: unknown[]) => mockReadFile(...args),
    },
}));
// Also mock the un-prefixed form in case the dev imports from 'fs/promises'.
vi.mock('fs/promises', () => ({
    readFile: (...args: unknown[]) => mockReadFile(...args),
    default: {
        readFile: (...args: unknown[]) => mockReadFile(...args),
    },
}));

// getAdminToken's ROK-1466 fallback reads Playwright's storageState with
// sync `fs`, which the fs/promises mocks above do not cover. Unmocked, it
// reads the real AUTH_DIR (`/tmp/rl-playwright-auth` on a fleet runner) and
// returns a live JWT whenever a Playwright run left a fresh admin.json there.
const mockReadStorageState = vi.fn(
    (..._args: unknown[]): string | null => null,
);
vi.mock('./storage-state', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./storage-state')>()),
    readTokenFromStorageState: (...args: unknown[]) =>
        mockReadStorageState(...args),
}));

const TOKEN_VALUE = 'jwt-from-disk-aaa.bbb.ccc';
const FALLBACK_TOKEN = 'jwt-from-fallback-xxx.yyy.zzz';

function makeEnoent(): NodeJS.ErrnoException {
    const err = new Error(
        "ENOENT: no such file or directory, open 'admin-token.json'",
    ) as NodeJS.ErrnoException;
    err.code = 'ENOENT';
    return err;
}

describe('getAdminToken (ROK-1085)', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.resetModules();
        mockReadFile.mockReset();
        mockReadStorageState.mockReset().mockReturnValue(null);
        fetchSpy = vi.fn(async () =>
            new Response(JSON.stringify({ access_token: FALLBACK_TOKEN }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('reads admin-token.json and returns access_token without calling fetch', async () => {
        mockReadFile.mockResolvedValueOnce(
            JSON.stringify({
                access_token: TOKEN_VALUE,
                issued_at: new Date().toISOString(),
            }),
        );

        const { getAdminToken } = await import('./api-helpers');
        const token = await getAdminToken();

        expect(token).toBe(TOKEN_VALUE);
        expect(mockReadFile).toHaveBeenCalledTimes(1);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('falls back to POST /auth/local when admin-token.json is missing', async () => {
        mockReadFile.mockRejectedValueOnce(makeEnoent());

        const { getAdminToken } = await import('./api-helpers');
        const token = await getAdminToken();

        // The implementation MUST attempt a file read first — otherwise the
        // happy-path optimization (test 1) cannot exist. With the planned
        // implementation, mockReadFile is called once and rejects with ENOENT,
        // then fetch is called as the fallback.
        expect(mockReadFile).toHaveBeenCalledTimes(1);
        expect(token).toBe(FALLBACK_TOKEN);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(String(url)).toContain('/auth/local');
        expect(init?.method).toBe('POST');
    });

    it('falls back to POST /auth/local when on-disk token is older than 50 min (ROK-1149)', async () => {
        const stale = new Date(Date.now() - 51 * 60 * 1000).toISOString();
        mockReadFile.mockResolvedValueOnce(
            JSON.stringify({ access_token: TOKEN_VALUE, issued_at: stale }),
        );

        const { getAdminToken } = await import('./api-helpers');
        const token = await getAdminToken();

        expect(mockReadFile).toHaveBeenCalledTimes(1);
        expect(token).toBe(FALLBACK_TOKEN);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('caches the token in-process — second call hits neither fs nor fetch', async () => {
        mockReadFile.mockResolvedValueOnce(
            JSON.stringify({
                access_token: TOKEN_VALUE,
                issued_at: new Date().toISOString(),
            }),
        );

        const { getAdminToken } = await import('./api-helpers');
        const first = await getAdminToken();
        const second = await getAdminToken();

        expect(first).toBe(TOKEN_VALUE);
        expect(second).toBe(TOKEN_VALUE);
        expect(mockReadFile).toHaveBeenCalledTimes(1);
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// createLineupOrRetry (ROK-1167)
// ---------------------------------------------------------------------------

function jsonRes(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

function textRes(body: string, status: number) {
    return new Response(body, {
        status,
        headers: { 'Content-Type': 'text/plain' },
    });
}

describe('createLineupOrRetry (ROK-1167)', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.resetModules();
        fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns id when first POST /lineups responds 201', async () => {
        fetchSpy.mockResolvedValueOnce(jsonRes({ id: 42 }, 201));

        const { createLineupOrRetry } = await import('./api-helpers');
        const result = await createLineupOrRetry(
            'token-abc',
            { title: 'smoke-w0-foo Smoke Lineup' },
            'smoke-w0-foo-',
            { delayMs: 0 },
        );

        expect(result).toEqual({ id: 42 });
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(String(url)).toContain('/lineups');
        expect(init?.method).toBe('POST');
    });

    it('on 409 → calls /admin/test/reset-lineups with prefix, retries, returns id', async () => {
        fetchSpy.mockResolvedValueOnce(textRes('conflict', 409));
        fetchSpy.mockResolvedValueOnce(jsonRes({ ok: true }, 200));
        fetchSpy.mockResolvedValueOnce(jsonRes({ id: 7 }, 201));

        const { createLineupOrRetry } = await import('./api-helpers');
        const result = await createLineupOrRetry(
            'token-abc',
            { title: 'smoke-w1-bar Smoke Lineup' },
            'smoke-w1-bar-',
            { delayMs: 0 },
        );

        expect(result).toEqual({ id: 7 });
        expect(fetchSpy).toHaveBeenCalledTimes(3);
        const [resetUrl, resetInit] = fetchSpy.mock.calls[1] as [
            string,
            RequestInit,
        ];
        expect(String(resetUrl)).toContain('/admin/test/reset-lineups');
        expect(resetInit?.method).toBe('POST');
        expect(JSON.parse(String(resetInit?.body))).toEqual({
            titlePrefix: 'smoke-w1-bar-',
        });
    });

    it('throws after exhausting attempts with prefix + last status + body in the message', async () => {
        for (let i = 0; i < 10; i++) {
            fetchSpy.mockResolvedValueOnce(textRes('still conflict', 409));
        }

        const { createLineupOrRetry } = await import('./api-helpers');
        const promise = createLineupOrRetry(
            'token-abc',
            { title: 'smoke-w2-baz Smoke Lineup' },
            'smoke-w2-baz-',
            { attempts: 3, delayMs: 0 },
        );

        await expect(promise).rejects.toThrow(/smoke-w2-baz-/);
        await expect(promise).rejects.toThrow(/409/);
        await expect(promise).rejects.toThrow(/still conflict/);

        // 3 attempts × (POST /lineups + reset) = 6 fetch calls.
        expect(fetchSpy).toHaveBeenCalledTimes(6);
    });
});

// ---------------------------------------------------------------------------
// waitForLineupStatus (ROK-1286)
// ---------------------------------------------------------------------------

describe('waitForLineupStatus (ROK-1286)', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.resetModules();
        fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('polls GET /lineups/:id and returns the detail once status matches target', async () => {
        fetchSpy.mockResolvedValueOnce(jsonRes({ id: 5, status: 'building' }, 200));
        fetchSpy.mockResolvedValueOnce(jsonRes({ id: 5, status: 'voting' }, 200));

        const { waitForLineupStatus } = await import('./api-helpers');
        const result = await waitForLineupStatus('tok', 5, 'voting', {
            intervalMs: 0,
            timeoutMs: 2_000,
        });

        expect(result).toMatchObject({ id: 5, status: 'voting' });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        const [url] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(String(url)).toContain('/lineups/5');
    });

    it('throws with the lineup id, target, and last observed status on timeout', async () => {
        fetchSpy.mockImplementation(async () =>
            jsonRes({ id: 9, status: 'building' }, 200),
        );

        const { waitForLineupStatus } = await import('./api-helpers');
        const promise = waitForLineupStatus('tok', 9, 'archived', {
            intervalMs: 1,
            timeoutMs: 30,
        });

        await expect(promise).rejects.toThrow(/lineup 9/);
        await expect(promise).rejects.toThrow(/archived/);
        await expect(promise).rejects.toThrow(/building/);
    });
});

describe('write helpers throw on a refusal (ROK-2438)', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.resetModules();
        fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each(['apiPost', 'apiPut', 'apiPatch'] as const)(
        '%s throws with method, path, status and the body excerpt on a 403',
        async (name) => {
            fetchSpy.mockResolvedValueOnce(jsonRes({ statusCode: 403, message: 'Plugin wow is not active' }, 403));
            const helpers = await import('./api-helpers');
            const promise = helpers[name]('tok', '/plugins/wow/thing', { a: 1 });
            await expect(promise).rejects.toThrow(/^(POST|PUT|PATCH) \/plugins\/wow\/thing → HTTP 403: .*Plugin wow is not active/);
        },
    );

    it('caps the body excerpt at 300 characters', async () => {
        fetchSpy.mockResolvedValueOnce(textRes('x'.repeat(1000), 400));
        const { apiPost } = await import('./api-helpers');
        const err = await apiPost('tok', '/p').catch((e: unknown) => e as Error);
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toBe(`POST /p → HTTP 400: ${'x'.repeat(300)}`);
    });

    it('apiPost returns null for an empty 204 body and parsed JSON for a 201', async () => {
        fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }));
        fetchSpy.mockResolvedValueOnce(jsonRes({ id: 7 }, 201));
        const { apiPost } = await import('./api-helpers');
        expect(await apiPost('tok', '/empty')).toBeNull();
        expect(await apiPost('tok', '/created', { b: 1 })).toEqual({ id: 7 });
    });

    it('apiGet stays nullable on a non-2xx while apiGetOrThrow throws', async () => {
        fetchSpy.mockResolvedValueOnce(textRes('nope', 404));
        fetchSpy.mockResolvedValueOnce(textRes('nope', 404));
        const { apiGet, apiGetOrThrow } = await import('./api-helpers');
        expect(await apiGet('tok', '/missing')).toBeNull();
        await expect(apiGetOrThrow('tok', '/missing')).rejects.toThrow('GET /missing → HTTP 404: nope');
    });

    it('apiRequest never throws on a status and exposes status + body', async () => {
        fetchSpy.mockResolvedValueOnce(jsonRes({ message: 'already exists' }, 409));
        const { apiRequest } = await import('./api-helpers');
        const res = await apiRequest('POST', 'tok', '/dupe', { a: 1 });
        expect(res).toEqual({ status: 409, ok: false, body: { message: 'already exists' } });
        const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(init.method).toBe('POST');
        expect(init.body).toBe(JSON.stringify({ a: 1 }));
    });
});
