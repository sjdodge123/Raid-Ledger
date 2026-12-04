/**
 * TDB L4594 (ROK-2405): finishing or skipping onboarding resumes the deep
 * link AuthGuard saved, after the invite claim and the poll share.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { consumeAuthRedirect, saveAuthRedirect } from '../../lib/auth-redirect';
import { savePendingPollShare } from '../../lib/poll-share-redirect';
import { getPostOnboardingRedirect } from './post-onboarding-redirect';

const DEEP_LINK = '/profile/gaming/characters?game=5';

describe('getPostOnboardingRedirect', () => {
    afterEach(() => sessionStorage.clear());

    it('falls back to /calendar when nothing is pending', () => {
        expect(getPostOnboardingRedirect()).toBe('/calendar');
    });

    it('resumes the saved deep link instead of /calendar', () => {
        saveAuthRedirect(DEEP_LINK);
        expect(
            getPostOnboardingRedirect(),
            'the ?game= deep link must survive onboarding',
        ).toBe(DEEP_LINK);
        expect(
            consumeAuthRedirect(),
            'the saved redirect is consumed exactly once',
        ).toBeNull();
    });

    it('still prefers a pending invite claim over the saved deep link', () => {
        saveAuthRedirect(DEEP_LINK);
        sessionStorage.setItem('invite_code', 'abc123');
        expect(getPostOnboardingRedirect()).toBe('/i/abc123?claim=1');
        expect(
            consumeAuthRedirect(),
            'the losing deep link is cleared, not left to hijack a later sign-in',
        ).toBeNull();
    });

    it('still prefers a pending poll share over the saved deep link', () => {
        saveAuthRedirect(DEEP_LINK);
        savePendingPollShare('tok');
        expect(getPostOnboardingRedirect()).toBe('/p/poll/tok');
        expect(consumeAuthRedirect()).toBeNull();
    });

    it('never returns an off-site saved redirect (safeReturnPath)', () => {
        saveAuthRedirect('//evil.example/phish');
        expect(getPostOnboardingRedirect()).toBe('/calendar');
    });
});
