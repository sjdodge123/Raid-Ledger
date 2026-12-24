/**
 * Roster slot section components for Event Detail page.
 * Extracted from event-detail-page.tsx for file size compliance (ROK-719).
 */
import type { JSX, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { EventResponseDto } from '@raid-ledger/contract';
import type { ViewerEventRosterDto, ViewerRosterWithAssignments } from '../../lib/api/viewer-event-schemas';
import { RosterBuilder } from '../../components/roster';
import { GameTimeWidget } from '../../components/features/game-time/GameTimeWidget';
import { AutoSubToggle, SignedUpActions } from './EventDetailSubComponents';
import { mapGameTimeAttendees } from './event-detail-sub-helpers';
import { Button } from '../../components/ui/button';
import { SeriesNotSignedUpSlot } from '../../components/events/series-signup/SeriesSignupSlots';
import type { useEventDetailHandlers } from './use-event-detail-handlers';
import { buttonClass } from '../../components/ui/button-classes';
import { SignupsPausedNote } from './ReschedulingBanner';

function RosterSlotHeader({ event, canManageRoster, canJoinSlot, isRescheduling, isMMOGame, isAuthenticated, isSignedUp, userSignup, handlers }: {
    event: EventResponseDto; canManageRoster: boolean; canJoinSlot: boolean; isRescheduling: boolean; isMMOGame: boolean;
    isAuthenticated: boolean; isSignedUp: boolean; userSignup: { status: string } | undefined; handlers: ReturnType<typeof useEventDetailHandlers>;
}) {
    return (
        <div className="event-detail-slots__header">
            <h2>
                Roster Slots
                {canManageRoster && <span className="badge badge--indigo hidden md:inline-flex">Click slot to assign</span>}
                {canJoinSlot && <span className="badge badge--green hidden md:inline-flex">Click to Join</span>}
            </h2>
            <div className="flex items-center gap-2">
                {canManageRoster && !isMMOGame && <AutoSubToggle event={event} handlers={handlers} />}
                {!isAuthenticated && !isRescheduling && <Link to="/login" className={buttonClass({ size: 'sm' })}>Login to Join</Link>}
                {canJoinSlot && <Button size="sm" className="whitespace-nowrap" onClick={handlers.handleSignup} disabled={handlers.signup.isPending}>{handlers.signup.isPending ? 'Joining...' : 'Join Event'}</Button>}
                {(canJoinSlot || (isRescheduling && isAuthenticated && !isSignedUp)) && <SeriesNotSignedUpSlot event={event} isJoinPaused={isRescheduling} />}
                {isSignedUp && <SignedUpActions event={event} userSignup={userSignup} handlers={handlers} />}
            </div>
            {isRescheduling && <SignupsPausedNote />}
        </div>
    );
}

function buildStickyExtra(isAuthenticated: boolean, event: EventResponseDto, roster: ViewerEventRosterDto | undefined) {
    if (!isAuthenticated || !event.startTime || !event.endTime) return undefined;
    return (
        <GameTimeWidget eventStartTime={event.startTime} eventEndTime={event.endTime} eventTitle={event.title}
            gameName={event.game?.name} gameSlug={event.game?.slug} coverUrl={event.game?.coverUrl} description={event.description}
            creatorUsername={event.creator?.username}
            attendees={mapGameTimeAttendees(roster)}
            attendeeCount={roster?.count} />
    );
}

/**
 * Roster slot section with RosterBuilder. `hubPrompt` (ROK-1893 P1) renders
 * directly under the header that carries the viewer's Join / signed-up state,
 * so the "Join <hub>?" prompt is on screen right after a signup.
 * `isRescheduling` (ROK-2465) swaps every sign-up control — an organizer's
 * self-assign included — for the "Sign-ups are paused" line; a series member
 * skipping this night keeps Leave series.
 */
export function RosterSlotSection({ event, eventId, roster, rosterAssignments, isAuthenticated, isSignedUp, userSignup, canManageRoster, canJoinSlot, isRescheduling, isMMOGame, handlers, user, hubPrompt }: {
    event: EventResponseDto; eventId: number; roster: ViewerEventRosterDto | undefined; rosterAssignments: ViewerRosterWithAssignments | undefined;
    isAuthenticated: boolean; isSignedUp: boolean; userSignup: { status: string } | undefined;
    canManageRoster: boolean; canJoinSlot: boolean; isRescheduling: boolean; isMMOGame: boolean; handlers: ReturnType<typeof useEventDetailHandlers>; user: { id: number } | null | undefined;
    hubPrompt?: ReactNode;
}): JSX.Element | null {
    if (!rosterAssignments) return null;
    return (
        <div className="event-detail-slots" id="event-roster-section">
            <RosterSlotHeader event={event} canManageRoster={canManageRoster} canJoinSlot={canJoinSlot} isRescheduling={isRescheduling} isMMOGame={isMMOGame}
                isAuthenticated={isAuthenticated} isSignedUp={isSignedUp} userSignup={userSignup} handlers={handlers} />
            {hubPrompt}
            <RosterBuilder pool={rosterAssignments.pool as never} assignments={rosterAssignments.assignments as never} slots={rosterAssignments.slots as never}
                onRosterChange={handlers.handleRosterChange as never} canEdit={canManageRoster} onSlotClick={isRescheduling ? undefined : handlers.handleSlotClick} canJoin={canJoinSlot}
                currentUserId={user?.id}
                onSelfRemove={isSignedUp && !canManageRoster ? handlers.handleSelfRemove : undefined}
                onGenerateInviteLink={canManageRoster ? handlers.handleGenerateInviteLink : undefined}
                pugs={handlers.pugs} onRemovePug={canManageRoster ? handlers.handleRemovePug : undefined}
                onRegeneratePugLink={canManageRoster ? handlers.handleRegeneratePugLink : undefined} eventId={eventId}
                onRemoveFromEvent={canManageRoster ? handlers.handleRemoveFromEvent : undefined}
                gameId={event.game?.id} isMMOEvent={isMMOGame} stickyExtra={buildStickyExtra(isAuthenticated, event, roster)} />
        </div>
    );
}
