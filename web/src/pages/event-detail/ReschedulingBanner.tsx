/**
 * ROK-2465 — the event page while the event's reschedule poll is open: the
 * §4.7 `warning` status banner that leads to the poll (it takes the cancelled
 * banner's slot, never both), and the line that stands in for sign-up.
 */
import type { JSX } from 'react';
import { Link } from 'react-router-dom';
import { ClockIcon } from '@heroicons/react/24/outline';
import type { EventReschedulingPollDto } from '@raid-ledger/contract';
import { buttonClass } from '../../components/ui/button-classes';
import { useTimezoneStore } from '../../stores/timezone-store';

/** The poll's closing day (e.g. "Tue, Jan 5") in the viewer's timezone. */
function useClosingDay(closesAt: string | null | undefined): string | null {
    const timeZone = useTimezoneStore((s) => s.resolved);
    if (!closesAt) return null;
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone }).format(new Date(closesAt));
}

export function ReschedulingBanner({ event, isRescheduling }: {
    event: { reschedulingPoll?: EventReschedulingPollDto | null | undefined };
    /** False for a cancelled event, which shows only the cancelled banner. */
    isRescheduling: boolean;
}): JSX.Element | null {
    const poll = event.reschedulingPoll;
    const closingDay = useClosingDay(poll?.closesAt);
    if (!isRescheduling || !poll) return null;
    return (
        <div role="status" data-testid="rescheduling-banner"
            className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-warning/10 border border-warning/30 rounded-lg px-4 py-3 mb-4">
            <div className="min-w-0">
                <p className="flex items-center gap-2 text-warning font-semibold text-sm">
                    <ClockIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    This event is being rescheduled
                </p>
                <p className="text-sm text-secondary mt-1">
                    The old time is off. Vote on a new one{closingDay ? ` — the poll closes ${closingDay}.` : '.'}
                </p>
            </div>
            <Link to={`/community-lineup/${poll.lineupId}/schedule/${poll.matchId}`}
                className={buttonClass({ variant: 'primary', className: 'w-full sm:w-auto shrink-0' })}>
                Vote on a new time
            </Link>
        </div>
    );
}

/** Stands in for every sign-up control while the reschedule poll is open. */
export function SignupsPausedNote(): JSX.Element {
    return (
        <p className="w-full text-sm text-muted" data-testid="signups-paused">
            Sign-ups are paused until a new time is picked.
        </p>
    );
}
