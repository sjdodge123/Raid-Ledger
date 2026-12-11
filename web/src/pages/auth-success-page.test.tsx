/**
 * ROK-1367: silent-reauth one-shot guard edge case → timestamped cooldown.
 *
 * A silent (prompt=none) Discord re-auth can bounce back as `?error=...`
 * rather than the API's `?silent_failed=1`. `handleOAuthError` must NOT clear
 * the guard (clearing lets the next mount fire another silent attempt → an
 * infinite `/` ↔ Discord loop); the timestamped cooldown in silent-reauth.ts
 * governs re-enablement instead. The `?silent_failed=1` branch must still ARM
 * the guard (with a timestamp).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '../test/mocks/server';

import { renderWithProviders } from '../test/render-helpers';
import { AuthSuccessPage } from './auth-success-page';
import { toast } from '../lib/toast';
import { SILENT_GUARD_KEY } from '../lib/api/auth-storage-keys';
import { setAccessToken, getAccessToken } from '../lib/api/access-token-store';

vi.mock('../hooks/use-auth', () => ({ useAuth: () => ({ login: vi.fn() }) }));
vi.mock('../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/auth', () => ({ consumeAuthRedirect: () => null }));

describe('AuthSuccessPage — ROK-1367 silent-guard cooldown', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        vi.clearAllMocks();
    });

    it('does NOT clear the silent guard when Discord returns an OAuth error', async () => {
        // Guard armed (timestamped) by a prior silent attempt.
        const armed = String(Date.now());
        sessionStorage.setItem(SILENT_GUARD_KEY, armed);

        renderWithProviders(<AuthSuccessPage />, {
            initialEntries: ['/auth/success?error=access_denied'],
        });

        // The error path ran (toast fired) …
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        // … and left the guard intact so the cooldown governs retries.
        expect(sessionStorage.getItem(SILENT_GUARD_KEY)).toBe(armed);
    });

    it('arms a fresh timestamp guard on the ?silent_failed=1 branch', async () => {
        setAccessToken('stale');
        const before = Date.now();

        renderWithProviders(<AuthSuccessPage />, {
            initialEntries: ['/auth/success?silent_failed=1'],
        });

        await waitFor(() =>
            expect(sessionStorage.getItem(SILENT_GUARD_KEY)).not.toBeNull(),
        );
        expect(
            Number(sessionStorage.getItem(SILENT_GUARD_KEY)),
        ).toBeGreaterThanOrEqual(before);
        // The stale access token is dropped on the silent-failure path.
        expect(getAccessToken()).toBeNull();
    });
});

describe('AuthSuccessPage — ?error= copy is an own-key lookup (ROK-2448)', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        vi.clearAllMocks();
    });

    it.each(['__proto__', 'constructor', 'toString'])(
        'an inherited key (%s) toasts the generic login copy',
        async (key) => {
            renderWithProviders(<AuthSuccessPage />, {
                initialEntries: [`/auth/success?error=${key}`],
            });

            await waitFor(() =>
                expect(toast.error).toHaveBeenCalledWith('Login failed. Please try again.'),
            );
        },
    );

    it('a known code still toasts its own copy', async () => {
        renderWithProviders(<AuthSuccessPage />, {
            initialEntries: ['/auth/success?error=access_denied'],
        });

        await waitFor(() =>
            expect(toast.error).toHaveBeenCalledWith('Discord login was cancelled.'),
        );
    });
});

describe('AuthSuccessPage — ROK-1808 browser-bound auth code', () => {
    it('sends cookies with the code exchange (the rl_auth_code binding)', async () => {
        const seen: RequestCredentials[] = [];
        server.use(http.post('http://localhost:3000/auth/exchange-code', ({ request }) => {
            seen.push(request.credentials);
            return HttpResponse.json({ access_token: 'jwt' });
        }));

        renderWithProviders(<AuthSuccessPage />, {
            initialEntries: ['/auth/success?code=c1808'],
        });

        await waitFor(() => expect(seen).toEqual(['include']));
    });
});
