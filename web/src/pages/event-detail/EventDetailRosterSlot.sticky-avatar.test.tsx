/** ROK-2420 S2 — the roster's sticky game-time widget forwards the signed Discord avatar fields. */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { EventResponseDto } from '@raid-ledger/contract';
import type { ViewerEventRosterDto, ViewerRosterWithAssignments } from '../../lib/api/viewer-event-schemas';

const captured: { attendees?: unknown[] | undefined } = {};
vi.mock('../../components/features/game-time/GameTimeWidget', () => ({
    GameTimeWidget: (props: { attendees?: unknown[] }) => {
        captured.attendees = props.attendees;
        return null;
    },
}));
vi.mock('../../components/roster', () => ({
    RosterBuilder: ({ stickyExtra }: { stickyExtra?: ReactNode }) => <div>{stickyExtra}</div>,
}));

import { RosterSlotSection } from './EventDetailRosterSlot';

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';

function renderSection() {
    const event = { id: 1, title: 'Raid', startTime: '2026-12-12T18:00:00Z', endTime: '2026-12-12T21:00:00Z' } as unknown as EventResponseDto;
    const roster = {
        count: 1,
        signups: [{ id: 99, user: { id: 7, username: 'Karlach', avatar: null, customAvatarUrl: null, discordAvatarUrl: PROXY, discordLinked: true } }],
    } as unknown as ViewerEventRosterDto;
    const assignments = { pool: [], assignments: [], slots: null } as unknown as ViewerRosterWithAssignments;
    render(
        <MemoryRouter>
            <RosterSlotSection event={event} eventId={1} roster={roster} rosterAssignments={assignments}
                isAuthenticated isSignedUp={false} userSignup={undefined} canManageRoster={false} canJoinSlot={false} isRescheduling={false}
                isMMOGame={false} handlers={{} as never} user={null} />
        </MemoryRouter>,
    );
}

describe('RosterSlotSection sticky game-time widget (ROK-2420)', () => {
    it('passes attendees with discordAvatarUrl + discordLinked, keyed by user id', () => {
        renderSection();
        expect(captured.attendees?.[0]).toMatchObject({ id: 7, username: 'Karlach', discordAvatarUrl: PROXY, discordLinked: true });
    });
});
