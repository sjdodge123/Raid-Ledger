import { consumeAuthRedirect } from '../../lib/auth-redirect';
import { consumePendingPollShare } from '../../lib/poll-share-redirect';

/**
 * Where a user lands once onboarding is completed or skipped.
 *
 * Precedence: a pending invite claim, then a pending private-poll share
 * (ROK-1750 D5), then the deep link AuthGuard saved when it bounced the user
 * to onboarding (TDB L4594 — `consumeAuthRedirect` applies the 15-minute TTL
 * and `safeReturnPath`, so only a same-origin relative path comes back), and
 * finally `/calendar`. Any safe saved path resumes, so a new user who arrived
 * through a `/h/:token` hub invite lands back on that invite.
 */
export function getPostOnboardingRedirect(): string {
    // Always consumed, so a deep link that loses to an invite or a poll share
    // cannot linger and hijack a later sign-in in this tab.
    const savedDeepLink = consumeAuthRedirect();
    const pendingInvite = sessionStorage.getItem('invite_code');
    if (pendingInvite) {
        sessionStorage.removeItem('invite_code');
        return `/i/${pendingInvite}?claim=1`;
    }
    return consumePendingPollShare() ?? savedDeepLink ?? '/calendar';
}
