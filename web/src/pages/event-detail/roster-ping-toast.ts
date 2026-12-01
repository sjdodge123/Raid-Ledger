/**
 * ROK-2390 — what the web says after a reply that contained `@event`.
 * `not_signed_up` stays silent: the api already refused the ping and the
 * composer only shows for signed-up viewers, so there is nothing to act on.
 */
import type { RosterPingOutcome } from '@raid-ledger/contract';
import { toast } from '../../lib/toast';

/** The helper line under the reply box (only rendered when the viewer may reply). */
export const ROSTER_PING_HINT = 'Type @event to ping everyone signed up.';

export const ROSTER_PING_NOBODY = 'Nobody else is signed up yet.';

/** The toast text for an outcome, or null when nothing should be shown. */
export function rosterPingCopy(outcome: RosterPingOutcome | undefined): string | null {
    if (outcome === undefined) return null;
    switch (outcome.status) {
        case 'sent':
            return `Pinged ${outcome.pinged} ${outcome.pinged === 1 ? 'player' : 'players'}`;
        case 'cooldown':
            return `The roster was pinged recently. Try again in ${Math.ceil(outcome.retryInSec / 60)} min.`;
        case 'nobody':
            return ROSTER_PING_NOBODY;
        case 'not_signed_up':
            return null;
    }
}

/** Show the outcome's toast (a no-op for no outcome / `not_signed_up`). */
export function toastForRosterPing(outcome: RosterPingOutcome | undefined): void {
    const copy = rosterPingCopy(outcome);
    if (copy === null) return;
    if (outcome?.status === 'sent') toast.success(copy);
    else toast.info(copy);
}
