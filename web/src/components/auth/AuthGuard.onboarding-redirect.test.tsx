/**
 * TDB L4594 (ROK-2405): AuthGuard bounces a non-onboarded member to
 * /onboarding — it must save where they were going so onboarding can resume
 * it, and must never save /onboarding itself (no redirect loop).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { consumeAuthRedirect } from '../../lib/auth-redirect';
import { partialResult } from '../../test/partial-result';
import type { User } from '../../hooks/use-auth';
import { AuthGuard } from './AuthGuard';

vi.mock('../../hooks/use-auth', () => ({
    useAuth: vi.fn(),
    isAdmin: () => false,
}));

import { useAuth } from '../../hooks/use-auth';

const mockUseAuth = vi.mocked(useAuth);

/** Signed-in member; `onboardingCompletedAt` null means the FTE is pending. */
function signedIn(onboardingCompletedAt: string | null): void {
    const user: User = {
        id: 7,
        discordId: '123',
        username: 'newbie',
        displayName: null,
        avatar: null,
        customAvatarUrl: null,
        role: 'member',
        steamId: null,
        onboardingCompletedAt,
    };
    mockUseAuth.mockReturnValue(
        partialResult<ReturnType<typeof useAuth>>({
            user,
            isAuthenticated: true,
            isLoading: false,
        }),
    );
}

function renderGuard(route: string): void {
    render(
        <MemoryRouter initialEntries={[route]}>
            <Routes>
                <Route element={<AuthGuard />}>
                    <Route
                        path="/onboarding"
                        element={<div>Onboarding Page</div>}
                    />
                    <Route
                        path="/profile/gaming/characters"
                        element={<div>Characters Page</div>}
                    />
                </Route>
            </Routes>
        </MemoryRouter>,
    );
}

describe('AuthGuard — onboarding keeps the deep link', () => {
    afterEach(() => sessionStorage.clear());

    it('saves the requested path, query and hash before bouncing to /onboarding', () => {
        signedIn(null);
        renderGuard('/profile/gaming/characters?game=5#mains');
        expect(screen.getByText('Onboarding Page')).toBeInTheDocument();
        expect(
            consumeAuthRedirect(),
            'the ?game= deep link must be saved for after onboarding',
        ).toBe('/profile/gaming/characters?game=5#mains');
    });

    it('saves nothing for a user already on /onboarding (no redirect loop)', () => {
        signedIn(null);
        renderGuard('/onboarding');
        expect(screen.getByText('Onboarding Page')).toBeInTheDocument();
        expect(
            consumeAuthRedirect(),
            '/onboarding must never become its own return path',
        ).toBeNull();
    });

    it('saves nothing for an onboarded user', () => {
        signedIn('2026-12-01T00:00:00.000Z');
        renderGuard('/profile/gaming/characters?game=5');
        expect(screen.getByText('Characters Page')).toBeInTheDocument();
        expect(consumeAuthRedirect()).toBeNull();
    });
});
