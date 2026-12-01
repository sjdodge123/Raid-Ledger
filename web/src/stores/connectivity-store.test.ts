import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useConnectivityStore } from './connectivity-store';

// Mock the config module so fetch calls use a predictable URL
vi.mock('../lib/config', () => ({
    API_BASE_URL: 'http://localhost:3000',
}));

function resetStore() {
    useConnectivityStore.setState({
        status: 'checking',
        hasBeenOnline: false,
        lastOnlineAt: null,
        consecutiveFailures: 0,
    });
}

describe('useConnectivityStore — part 1', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('check() — successful response', () => {
        it('sets status to "online" on successful fetch', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().status).toBe('online');
        });

        it('sets hasBeenOnline to true on first success', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

            expect(useConnectivityStore.getState().hasBeenOnline).toBe(false);
            await useConnectivityStore.getState().check();
            expect(useConnectivityStore.getState().hasBeenOnline).toBe(true);
        });

        it('resets consecutiveFailures to 0 on success', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

            // Simulate some prior failures
            useConnectivityStore.setState({ consecutiveFailures: 3 });

            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().consecutiveFailures).toBe(0);
        });

        it('updates lastOnlineAt on success', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

            const before = Date.now();
            await useConnectivityStore.getState().check();
            const after = Date.now();

            const lastOnlineAt = useConnectivityStore.getState().lastOnlineAt;
            expect(lastOnlineAt).not.toBeNull();
            expect(lastOnlineAt!.getTime()).toBeGreaterThanOrEqual(before);
            expect(lastOnlineAt!.getTime()).toBeLessThanOrEqual(after);
        });
    });

});

describe('useConnectivityStore — part 2', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('check() — failed response (non-ok HTTP)', () => {
        it('increments consecutiveFailures on non-ok response', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));

            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().consecutiveFailures).toBe(1);
        });

        it('does NOT set status to "offline" after only 1 failure', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));

            // Start from checking
            useConnectivityStore.setState({ status: 'checking', consecutiveFailures: 0 });

            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().status).toBe('checking');
        });

        it('sets status to "offline" after 2 consecutive failures', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));

            await useConnectivityStore.getState().check(); // failure 1
            await useConnectivityStore.getState().check(); // failure 2

            expect(useConnectivityStore.getState().status).toBe('offline');
        });

        it('accumulates failures across multiple non-ok responses', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));

            await useConnectivityStore.getState().check();
            await useConnectivityStore.getState().check();
            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().consecutiveFailures).toBe(3);
        });
    });

    describe('check() — fetch throws (network error)', () => {
        it('increments consecutiveFailures on thrown error', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().consecutiveFailures).toBe(1);
        });

        it('sets status to "offline" after 2 consecutive thrown errors', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

            await useConnectivityStore.getState().check(); // failure 1
            await useConnectivityStore.getState().check(); // failure 2

            expect(useConnectivityStore.getState().status).toBe('offline');
        });

        it('does NOT set status to "offline" after only 1 thrown error', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

            useConnectivityStore.setState({ status: 'checking', consecutiveFailures: 0 });

            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().status).toBe('checking');
        });
    });

});

describe('useConnectivityStore — part 3', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('check() — recovery from offline', () => {
        it('resets consecutiveFailures on recovery after being offline', async () => {
            // Prime with failures
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
            await useConnectivityStore.getState().check();
            await useConnectivityStore.getState().check();
            expect(useConnectivityStore.getState().status).toBe('offline');

            // Now recover
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
            await useConnectivityStore.getState().check();

            expect(useConnectivityStore.getState().consecutiveFailures).toBe(0);
            expect(useConnectivityStore.getState().status).toBe('online');
        });
    });

});

describe('useConnectivityStore — part 4', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('startPolling() — part 1', () => {
        it('calls check() immediately on start', async () => {
            const mockFetch = vi.fn().mockResolvedValue({ ok: true });
            vi.stubGlobal('fetch', mockFetch);

            const stop = useConnectivityStore.getState().startPolling();

            // Flush only the microtasks/promises from the initial check (not the recursive poll timers)
            await Promise.resolve();
            await Promise.resolve();

            stop();

            expect(mockFetch).toHaveBeenCalled();
        });

        it('uses 60s interval when status is online', async () => {
            const mockFetch = vi.fn().mockResolvedValue({ ok: true });
            vi.stubGlobal('fetch', mockFetch);

            const stop = useConnectivityStore.getState().startPolling();

            // Let the initial check promise resolve
            await Promise.resolve();
            await Promise.resolve();

            const callCountAfterInit = mockFetch.mock.calls.length;

            // Advance less than 60s — no new poll timer fires
            await vi.advanceTimersByTimeAsync(59_000);
            expect(mockFetch.mock.calls.length).toBe(callCountAfterInit);

            // Cross the 60s threshold — the next poll timer fires
            await vi.advanceTimersByTimeAsync(1_001);
            // Flush the promise from that poll
            await Promise.resolve();
            await Promise.resolve();

            expect(mockFetch.mock.calls.length).toBeGreaterThan(callCountAfterInit);

            stop();
        });

        it('uses 3s initial interval when status is offline', async () => {
            // Start offline (2 failures already accumulated)
            useConnectivityStore.setState({
                status: 'offline',
                consecutiveFailures: 2,
                hasBeenOnline: false,
            });
            const mockFetch = vi.fn().mockResolvedValue({ ok: false });
            vi.stubGlobal('fetch', mockFetch);

            const stop = useConnectivityStore.getState().startPolling();

            // Let the initial check promise resolve
            await Promise.resolve();
            await Promise.resolve();

            const callCountAfterInit = mockFetch.mock.calls.length;

            // Advance past 3s — the first offline poll timer fires
            await vi.advanceTimersByTimeAsync(3_001);
            await Promise.resolve();
            await Promise.resolve();

            expect(mockFetch.mock.calls.length).toBeGreaterThan(callCountAfterInit);

            stop();
        });

    });

});

describe('useConnectivityStore — part 5', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('startPolling() — part 2', () => {
        it('applies exponential backoff for offline polls (3s, 6s, 12s, 24s, capped at 30s)', async () => {
            useConnectivityStore.setState({
                status: 'offline',
                consecutiveFailures: 2,
                hasBeenOnline: false,
            });
            const mockFetch = vi.fn().mockResolvedValue({ ok: false });
            vi.stubGlobal('fetch', mockFetch);

            const stop = useConnectivityStore.getState().startPolling();

            // Initial check
            await Promise.resolve();
            await Promise.resolve();
            const callsAfterInit = mockFetch.mock.calls.length;

            // 1st offline poll at 3s
            await vi.advanceTimersByTimeAsync(3_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 1);

            // 2nd offline poll at 6s (not before)
            await vi.advanceTimersByTimeAsync(5_000);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 1); // not yet
            await vi.advanceTimersByTimeAsync(1_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 2);

            // 3rd offline poll at 12s
            await vi.advanceTimersByTimeAsync(12_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 3);

            // 4th offline poll at 24s
            await vi.advanceTimersByTimeAsync(24_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 4);

            // 5th offline poll capped at 30s (not 48s)
            await vi.advanceTimersByTimeAsync(29_000);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 4); // not yet
            await vi.advanceTimersByTimeAsync(1_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsAfterInit + 5);

            stop();
        });

    });

});

describe('useConnectivityStore — part 6', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('startPolling() — part 3', () => {
        it('resets backoff when recovering to online', async () => {
            useConnectivityStore.setState({
                status: 'offline',
                consecutiveFailures: 2,
                hasBeenOnline: true,
            });

            // Start with failures to build up backoff
            const mockFetch = vi.fn().mockResolvedValue({ ok: false });
            vi.stubGlobal('fetch', mockFetch);

            const stop = useConnectivityStore.getState().startPolling();

            // Initial check (still offline)
            await Promise.resolve();
            await Promise.resolve();

            // 1st offline poll at 3s
            await vi.advanceTimersByTimeAsync(3_001);
            await Promise.resolve();
            await Promise.resolve();

            // 2nd offline poll at 6s
            await vi.advanceTimersByTimeAsync(6_001);
            await Promise.resolve();
            await Promise.resolve();

            // Now recover
            mockFetch.mockResolvedValue({ ok: true });

            // 3rd offline poll at 12s — this one succeeds, goes online
            await vi.advanceTimersByTimeAsync(12_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(useConnectivityStore.getState().status).toBe('online');

            // Next poll should use 60s online interval
            const callsBeforeOnlinePoll = mockFetch.mock.calls.length;
            await vi.advanceTimersByTimeAsync(59_000);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsBeforeOnlinePoll); // not yet

            await vi.advanceTimersByTimeAsync(1_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBe(callsBeforeOnlinePoll + 1);

            // Go offline again — should start backoff from 3s, not continue from 12s
            mockFetch.mockResolvedValue({ ok: false });

            // Let the online poll complete (which will fail now)
            await vi.advanceTimersByTimeAsync(60_001);
            await Promise.resolve();
            await Promise.resolve();
            await vi.advanceTimersByTimeAsync(60_001);
            await Promise.resolve();
            await Promise.resolve();

            // Now offline again — verify the next interval is 3s (reset backoff)
            expect(useConnectivityStore.getState().status).toBe('offline');
            const callsAfterOffline = mockFetch.mock.calls.length;
            await vi.advanceTimersByTimeAsync(3_001);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockFetch.mock.calls.length).toBeGreaterThan(callsAfterOffline);

            stop();
        });

    });

});

describe('useConnectivityStore — part 7', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('startPolling() — part 4', () => {
        it('returns a cleanup function that stops polling', async () => {
            const mockFetch = vi.fn().mockResolvedValue({ ok: true });
            vi.stubGlobal('fetch', mockFetch);

            const stop = useConnectivityStore.getState().startPolling();

            // Let initial check resolve (fetch mock + performCheck await + .then chain)
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            const callCountAtStop = mockFetch.mock.calls.length;
            stop();

            // After cleanup, advancing well past the poll interval should not trigger more fetches
            await vi.advanceTimersByTimeAsync(60_000);
            expect(mockFetch.mock.calls.length).toBe(callCountAtStop);
        });

    });

});

describe('useConnectivityStore — liveness probe (ROK-2377)', () => {
    beforeEach(() => {
        resetStore();
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('polls the unthrottled /health/live route', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
        vi.stubGlobal('fetch', fetchMock);

        await useConnectivityStore.getState().check();

        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3000/health/live',
            expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
    });

    it('treats a 429 as online, since the server answered', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429 }));
        useConnectivityStore.setState({ status: 'offline', consecutiveFailures: 3 });

        await useConnectivityStore.getState().check();
        await useConnectivityStore.getState().check();

        expect(useConnectivityStore.getState().status).toBe('online');
        expect(useConnectivityStore.getState().consecutiveFailures).toBe(0);
    });

    it('still counts a 503 as a failure', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));

        await useConnectivityStore.getState().check();
        await useConnectivityStore.getState().check();

        expect(useConnectivityStore.getState().status).toBe('offline');
    });
});
