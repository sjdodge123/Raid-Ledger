/** ROK-2465 — the roster header's series slot while the event's reschedule poll is open. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import type { SeriesSignupStateDto } from '@raid-ledger/contract';
import type { ViewerRosterWithAssignments } from '../../lib/api/viewer-event-schemas';
import { renderWithProviders } from '../../test/render-helpers';
import { createMockEvent } from '../../test/factories';
import { activeMembership, night, seriesState } from '../../components/events/series-signup/series-signup.test-helpers';

const env = vi.hoisted(() => ({ state: undefined as SeriesSignupStateDto | undefined }));
vi.mock('../../components/features/game-time/GameTimeWidget', () => ({ GameTimeWidget: () => null }));
vi.mock('../../components/roster', () => ({ RosterBuilder: () => null }));
vi.mock('../../hooks/use-series-signup', () => ({
    useSeriesSignupState: vi.fn(() => ({ data: env.state })),
    useLeaveSeries: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
    useJoinSeries: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
}));

import { RosterSlotSection } from './EventDetailRosterSlot';

const event = createMockEvent({ id: 10, title: 'Weekly Raid Night', recurrenceGroupId: '22222222-2222-4222-8222-222222222222' });
const assignments: ViewerRosterWithAssignments = { eventId: 10, pool: [], assignments: [] };
const SKIPPED_NIGHT = seriesState([night(10, 48, 'stays_inactive'), night(11, 216, 'in_series', 'signed_up')], { membership: activeMembership() });
const NON_MEMBER = seriesState([night(10, 48, 'will_create'), night(11, 216, 'will_create')]);

/** A signed-in viewer who is not signed up; the page turns `canJoinSlot` off while rescheduling. */
function renderSection(isRescheduling: boolean) {
    renderWithProviders(
        <RosterSlotSection event={event} eventId={10} roster={undefined} rosterAssignments={assignments}
            isAuthenticated isSignedUp={false} userSignup={undefined} canManageRoster={false} canJoinSlot={!isRescheduling}
            isRescheduling={isRescheduling} isMMOGame={false} handlers={{ signup: { isPending: false } } as never} user={{ id: 1 }} />,
    );
}

describe('RosterSlotSection series slot during a reschedule poll', () => {
    beforeEach(() => { env.state = undefined; });

    it('a member skipping this night keeps the note and Leave series, without Join Event', () => {
        env.state = SKIPPED_NIGHT;
        renderSection(true);
        expect(screen.queryByTestId('leave-series'), 'Leave series is not a sign-up control').toBeInTheDocument();
        expect(screen.getByTestId('series-skipped-night')).toHaveTextContent('Skipping');
        expect(screen.getByTestId('signups-paused')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Join Event' })).toBeNull();
    });

    it('a non-member is not offered Join series', () => {
        env.state = NON_MEMBER;
        renderSection(true);
        expect(screen.queryByTestId('join-series-button'), 'Join series is a sign-up control').toBeNull();
    });

    it('control: without a poll a non-member gets Join Event and Join series', () => {
        env.state = NON_MEMBER;
        renderSection(false);
        expect(screen.getByRole('button', { name: 'Join Event' })).toBeInTheDocument();
        expect(screen.getByTestId('join-series-button')).toBeInTheDocument();
    });
});
