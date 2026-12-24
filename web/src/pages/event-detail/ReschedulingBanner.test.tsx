/** ROK-2465 — the event page's "being rescheduled" banner and the paused sign-up line. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EventReschedulingPollDto } from '@raid-ledger/contract';
import { useTimezoneStore } from '../../stores/timezone-store';
import { ReschedulingBanner, SignupsPausedNote } from './ReschedulingBanner';

const POLL: EventReschedulingPollDto = { matchId: 41, lineupId: 40, closesAt: '2027-01-06T03:00:00.000Z' };

function renderBanner(reschedulingPoll: EventReschedulingPollDto | null | undefined, isRescheduling = true) {
    render(<MemoryRouter><ReschedulingBanner event={{ reschedulingPoll }} isRescheduling={isRescheduling} /></MemoryRouter>);
}

describe('ReschedulingBanner (ROK-2465)', () => {
    const originalResolved = useTimezoneStore.getState().resolved;
    beforeEach(() => useTimezoneStore.setState({ resolved: 'UTC' }));
    afterEach(() => useTimezoneStore.setState({ resolved: originalResolved }));

    it('says the event is being rescheduled and links to its poll', () => {
        renderBanner(POLL);
        const banner = screen.getByRole('status');
        expect(banner).toHaveTextContent('This event is being rescheduled');
        expect(banner).toHaveTextContent('The old time is off. Vote on a new one — the poll closes Wed, Jan 6.');
        expect(screen.getByRole('link', { name: 'Vote on a new time' })).toHaveAttribute('href', '/community-lineup/40/schedule/41');
    });

    it("gives the closing day in the viewer's timezone", () => {
        useTimezoneStore.setState({ resolved: 'America/New_York' });
        renderBanner(POLL);
        expect(screen.getByRole('status')).toHaveTextContent('the poll closes Tue, Jan 5.');
    });

    it('leaves the closing day out when the poll has no deadline', () => {
        renderBanner({ ...POLL, closesAt: null });
        expect(screen.getByText('The old time is off. Vote on a new one.')).toBeInTheDocument();
    });

    it.each([
        ['there is no open poll', null, true],
        ['the event is not in a rescheduling state', POLL, false],
    ])('renders nothing when %s', (_label, poll, isRescheduling) => {
        renderBanner(poll, isRescheduling);
        expect(screen.queryByTestId('rescheduling-banner')).toBeNull();
    });

    it('SignupsPausedNote says why there is no sign-up', () => {
        render(<SignupsPausedNote />);
        expect(screen.getByTestId('signups-paused')).toHaveTextContent('Sign-ups are paused until a new time is picked.');
    });
});
