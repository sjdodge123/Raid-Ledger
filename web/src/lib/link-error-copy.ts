/**
 * ROK-2448: the fixed copy for a link-error landing
 * (`?linked=error&code=…` / `?steam=error&code=…`). The api sends a short code
 * (`api/src/auth/link-error-code.helpers.ts`), never its own text; an unknown
 * or missing code — or any legacy `?message=` text — shows one generic
 * message. Query text is never rendered, so a crafted link cannot choose the
 * wording of a first-party toast.
 */
import { TWITCH_LINK_CANCELLED_MESSAGE, TWITCH_LINK_TAKEN_MESSAGE } from '@raid-ledger/contract';

export const GENERIC_LINK_ERROR = 'Could not link that account. Please try again.';

const LINK_ERROR_COPY: ReadonlyMap<string, string> = new Map([
    ['link_expired', 'Link request expired. Please try again.'],
    ['link_invalid_state', 'That link request is no longer valid. Please start linking again from your profile.'],
    ['discord_not_configured', 'Discord linking is not set up yet. Please ask an admin to set it up.'],
    ['steam_not_configured', 'Steam linking is not set up yet. Please ask an admin to set it up.'],
    ['discord_taken', 'This Discord account is already linked to another user'],
    ['discord_taken_google',
        "That Discord account already has its own Raid Ledger account. Sign out, sign in with Discord, and link Google from that account's Profile instead."],
    ['google_taken', 'This Google account is already linked to another Raid Ledger account'],
    ['google_unlink_first', 'Unlink your current Google account first'],
    ['google_unverified', 'Google has not verified the email on that account, so it cannot be linked.'],
    ['steam_taken', 'This Steam account is already linked to another user'],
    ['twitch_taken', TWITCH_LINK_TAKEN_MESSAGE],
    ['twitch_cancelled', TWITCH_LINK_CANCELLED_MESSAGE],
]);

/** The fixed copy for a landing's `code`, or the generic message. */
export function linkErrorCopy(code: string | null): string {
    return (code !== null && LINK_ERROR_COPY.get(code)) || GENERIC_LINK_ERROR;
}
