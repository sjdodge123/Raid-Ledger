import type { JSX } from 'react';
import { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useEventDetail } from '../hooks/use-events';
import { useAuth, isOperatorOrAdmin, type User } from '../hooks/use-auth';
import { EventBanner } from '../components/events/EventBanner';
import { GameServerStatusChip } from '../components/events/GameServerStatusChip';
import { isMMOSlotConfig } from '../utils/game-utils';
import type { EventResponseDto, VoiceChannelResponseDto } from '@raid-ledger/contract';
import type { ViewerEventRosterDto, ViewerRosterWithAssignments } from '../lib/api/viewer-event-schemas';
import { useGameRegistry } from '../hooks/use-game-registry';
import { useMyCharacters } from '../hooks/use-characters';
import { getEventStatus } from '../lib/event-utils';
import { useNotifReadSync } from '../hooks/use-notif-read-sync';
import { PluginSlot } from '../plugins';
import { useVoiceRoster } from '../hooks/use-voice-roster';
import { EventDetailSkeleton } from './event-detail/EventDetailSkeleton';
import { EventDetailRoster } from './event-detail/EventDetailRoster';
import { EventReportLinkCard } from './event-detail/EventReportLinkCard';
import { EventDiscussionSectionLazy } from './event-detail/event-discussion-lazy';
import { alphabetical } from './event-detail/event-detail-helpers';
import {
    ConfirmModalSection,
    CancelModalSection,
    RescheduleModalSection,
    InviteModalSection,
    RemoveConfirmModal,
    DeleteEventConfirmModal,
    SeriesScopeModalSection,
} from './event-detail/EventDetailModals';
import { useEventDetailHandlers } from './event-detail/use-event-detail-handlers';
import {
    EventDetailError,
    EventDetailSoftError,
    EventDetailFallbackSignup,
    EventDetailGameTimeWidget,
    EventDetailVoiceSection,
    EventDetailTopbar,
    CancelledBanner,
    PostEventSections,
    MobileQuickInfo,
} from './event-detail/EventDetailSubComponents';
import { SchemaValidationError } from '../lib/api/fetch-api';
import { RosterSlotSection } from './event-detail/EventDetailRosterSlot';
import { ReschedulingBanner, SignupsPausedNote } from './event-detail/ReschedulingBanner';
import { EventCalendarLine } from '../components/features/calendar-sync/EventCalendarLine';
import { ActivityTimeline } from '../components/common/ActivityTimeline';
import { HubJoinPromptsLazy } from '../components/hub/community/hub-join-prompt-lazy';
import './event-detail-page.css';

/** A planned temporary channel (no id yet, `plannedOpensAt` set) yields its name + open time and no url. */
function buildVoiceChannelLink(data: VoiceChannelResponseDto | null | undefined): { name: string; url: string; opensAt: string | null } | null {
    if (!data?.channelName) return null;
    if (!data.channelId) return data.plannedOpensAt ? { name: data.channelName, url: '', opensAt: data.plannedOpensAt } : null;
    const url = data.guildId ? `https://discord.com/channels/${data.guildId}/${data.channelId}` : '';
    return { name: data.channelName, url, opensAt: null };
}

function useBannerCollapse(event: EventResponseDto | undefined) {
    const bannerRef = useRef<HTMLDivElement>(null);
    const [isBannerCollapsed, setIsBannerCollapsed] = useState(false);
    useEffect(() => {
        const el = bannerRef.current;
        if (!el) return;
        const observer = new IntersectionObserver(([entry]) => { if (entry) setIsBannerCollapsed(!entry.isIntersecting); }, { threshold: 0, rootMargin: '-64px 0px 0px 0px' });
        observer.observe(el);
        return () => observer.disconnect();
    }, [event]);
    return { bannerRef, isBannerCollapsed };
}

function useEventDetailDerived(event: EventResponseDto | undefined, roster: ViewerEventRosterDto | undefined, rosterAssignments: ViewerRosterWithAssignments | undefined, user: User | null | undefined, isAuthenticated: boolean) {
    const { games } = useGameRegistry();
    const gameRegistryEntry = games.find((g) => g.id === event?.game?.id || g.slug === event?.game?.slug);
    const gameHasRoles = gameRegistryEntry?.hasRoles ?? event?.game?.hasRoles ?? false;
    const gameId = event?.game?.id;
    const { data: myCharsData } = useMyCharacters(gameId, !!gameId && !gameHasRoles);
    const shouldShowCharacterModal = !!gameId && (gameHasRoles || (myCharsData?.data?.length ?? 0) > 0);

    const userSignup = roster?.signups.find(s => s.user.id === user?.id);
    const isSignedUp = !!userSignup;
    const isEventCreator = user?.id != null && event?.creator?.id != null && user.id === event.creator.id;
    const canManageRoster = isEventCreator || isOperatorOrAdmin(user);

    const isCancelled = !!event?.cancelledAt;
    /** ROK-2465: the event's reschedule poll is open — the old time is off and sign-ups are paused. */
    const isRescheduling = !isCancelled && !!event?.reschedulingPoll;
    const isEnded = event ? getEventStatus(event.startTime, event.endTime) === 'ended' : false;
    const isInPool = isSignedUp && rosterAssignments?.pool.some(p => p.userId === user?.id);
    const canJoinSlot = isAuthenticated && (!isSignedUp || isInPool) && !isCancelled && !isRescheduling;
    const isMMOGame = isMMOSlotConfig(rosterAssignments?.slots);

    return { gameRegistryEntry, shouldShowCharacterModal, userSignup, isSignedUp, canManageRoster, isCancelled, isRescheduling, isEnded, rosterAssignments, canJoinSlot, isMMOGame };
}

function useEventDetailPageState() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const location = useLocation();
    const eventId = Number(id);
    useNotifReadSync();

    const navState = location.state as { fromCalendar?: boolean; calendarDate?: string; calendarView?: string } | null;
    const fromCalendar = navState?.fromCalendar === true && !!navState?.calendarDate;
    const hasHistory = location.key !== 'default';

    const { user, isAuthenticated } = useAuth();
    const { data: detail, isLoading: detailLoading, error: detailError, refetch: detailRefetch } = useEventDetail(eventId);
    const event = detail?.event;
    const roster = detail?.roster;
    const rosterAssignments = detail?.rosterAssignments;
    const pugs = detail?.pugs ?? [];
    const voiceChannelData = detail?.voiceChannel ?? null;

    return { eventId, navigate, navState, fromCalendar, hasHistory, user, isAuthenticated, event, detailLoading, detailError, detailRefetch, roster, rosterAssignments, pugs, voiceChannelData };
}

function useEventDetailVoice(event: EventResponseDto | undefined, eventId: number, voiceChannelData: VoiceChannelResponseDto | null) {
    const isAdHoc = event?.isAdHoc ?? false;
    const eventStatus = event ? getEventStatus(event.startTime, event.endTime) : null;
    const showVoiceRoster = isAdHoc || eventStatus === 'live';
    const voiceRoster = useVoiceRoster(showVoiceRoster ? eventId : null);
    const voiceChannel = isAdHoc ? null : buildVoiceChannelLink(voiceChannelData);
    return { isAdHoc, eventStatus, showVoiceRoster, voiceRoster, voiceChannel };
}

type EventDetailDerived = ReturnType<typeof useEventDetailDerived>;
type EventDetailHandlers = ReturnType<typeof useEventDetailHandlers>;
type ModalState = ReturnType<typeof useModalState>;

type EventDetailModalsProps = ModalState & {
    event: EventResponseDto; eventId: number; derived: EventDetailDerived; handlers: EventDetailHandlers;
    roster: ViewerEventRosterDto | undefined;
};

/** `?action=cancel|reschedule&reason=…` deep link: the action, the reason, and a clear that drops both params. */
function useModalDeepLink(searchParams: URLSearchParams, setSearchParams: ModalState['setSearchParams']): { action: string | null; reason: string | undefined; clear: () => void } {
    const action = searchParams.get('action');
    const clear = (): void => {
        if (!action) return;
        const next = new URLSearchParams(searchParams);
        next.delete('action');
        next.delete('reason');
        setSearchParams(next, { replace: true });
    };
    return { action, reason: searchParams.get('reason') ?? undefined, clear };
}

/** The series scope picker; "cancel this occurrence" hands off to the single-event cancel modal. */
function SeriesModal({ eventId, handlers, seriesAction, setSeriesAction, setShowCancelModal }: Pick<EventDetailModalsProps, 'eventId' | 'handlers' | 'seriesAction' | 'setSeriesAction' | 'setShowCancelModal'>): JSX.Element {
    return (
        <SeriesScopeModalSection show={seriesAction !== null} action={seriesAction ?? 'edit'} eventId={eventId}
            onClose={() => setSeriesAction(null)} isPending={handlers.isSeriesPending}
            onSeriesConfirm={(action, scope) => {
                if (action === 'cancel' && scope === 'this') {
                    setSeriesAction(null);
                    setShowCancelModal(true);
                    return;
                }
                handlers.handleSeriesConfirm(action, scope);
            }} />
    );
}

function EventDetailModals(props: EventDetailModalsProps): JSX.Element {
    const { event, eventId, derived, handlers, showCancelModal, setShowCancelModal, showRescheduleModal, setShowRescheduleModal, showInviteModal, setShowInviteModal, roster } = props;
    const deepLink = useModalDeepLink(props.searchParams, props.setSearchParams);
    const canDeepLink = derived.canManageRoster;
    return (
        <>
            <ConfirmModalSection show={handlers.showConfirmModal} onClose={handlers.closeConfirmModal} onConfirm={handlers.handleSelectionConfirm} onSkip={handlers.handleSelectionSkip}
                isConfirming={handlers.signup.isPending} gameId={derived.gameRegistryEntry?.id ?? event.game?.id ?? undefined} gameName={event.game?.name ?? undefined}
                hasRoles={derived.gameRegistryEntry?.hasRoles ?? true} gameSlug={event.game?.slug ?? undefined} preSelectedRole={handlers.preSelectedRole} eventId={eventId} />
            <CancelModalSection show={showCancelModal || (canDeepLink && deepLink.action === 'cancel')} eventId={eventId} eventTitle={event.title} signupCount={event.signupCount} gameId={event.game?.id} initialReason={deepLink.reason}
                onClose={() => { setShowCancelModal(false); deepLink.clear(); }} />
            <RescheduleModalSection show={showRescheduleModal || (canDeepLink && deepLink.action === 'reschedule')} eventId={eventId} currentStartTime={event.startTime} currentEndTime={event.endTime}
                eventTitle={event.title} gameId={event.game?.id} gameSlug={event.game?.slug} gameName={event.game?.name} coverUrl={event.game?.coverUrl} description={event.description}
                creatorUsername={event.creator?.username} signupCount={event.signupCount} initialReason={deepLink.reason}
                onClose={() => { setShowRescheduleModal(false); deepLink.clear(); }} />
            <DeleteEventConfirmModal isOpen={handlers.deleteConfirmOpen} eventTitle={event.title} onClose={handlers.closeDeleteConfirm}
                onConfirm={() => { void handlers.handleDelete(); }} isPending={handlers.isDeletePending} />
            <RemoveConfirmModal removeConfirm={handlers.removeConfirm} onClose={() => handlers.setRemoveConfirm(null)} onConfirm={handlers.handleConfirmRemoveFromEvent} isPending={handlers.adminRemoveUser.isPending} />
            <InviteModalSection show={showInviteModal} onClose={() => setShowInviteModal(false)} eventId={eventId} pugs={handlers.pugs} roster={roster} isMMOGame={derived.isMMOGame} canInviteMembers={derived.canManageRoster} />
            <SeriesModal {...props} />
        </>
    );
}

function useModalState() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [showRescheduleModal, setShowRescheduleModal] = useState(false);
    const [showCancelModal, setShowCancelModal] = useState(false);
    const [showInviteModal, setShowInviteModal] = useState(false);
    const [seriesAction, setSeriesAction] = useState<'edit' | 'delete' | 'cancel' | null>(null);
    return { searchParams, setSearchParams, showRescheduleModal, setShowRescheduleModal, showCancelModal, setShowCancelModal, showInviteModal, setShowInviteModal, seriesAction, setSeriesAction };
}

type PageState = ReturnType<typeof useEventDetailPageState>;
type VoiceState = ReturnType<typeof useEventDetailVoice>;

/** The viewer's overlapping signups for this event's time, if any. */
function EventConflictsNotice({ conflicts }: { conflicts: EventResponseDto['myConflicts'] }) {
    if (!conflicts || conflicts.length === 0) return null;
    return (
        <div className="bg-warning/10 border border-warning/30 rounded-lg p-3 mb-4">
            <p className="text-sm text-warning">
                {conflicts.map(c => `You're already signed up for ${c.title} at this time`).join('. ')}
            </p>
        </div>
    );
}

function EventDetailBodySections({ page, voice, derived, handlers }: {
    page: PageState & { event: EventResponseDto }; voice: VoiceState; derived: EventDetailDerived; handlers: EventDetailHandlers;
}) {
    // ROK-1893 P1: the hub join prompt sits with the signup state (roster header, or the fallback Join button).
    const hubPrompt = <HubJoinPromptsLazy eventId={page.eventId} enabled={page.isAuthenticated} hubTagged={page.event.guildId != null} />;
    return (
        <>
            <PostEventSections event={page.event} eventId={page.eventId} isCancelled={derived.isCancelled} isAdHoc={voice.isAdHoc} canManageRoster={derived.canManageRoster} />
            <EventReportLinkCard event={page.event} canManage={derived.canManageRoster} isCancelled={derived.isCancelled} />
            <MobileQuickInfo event={page.event} roster={page.roster} isSignedUp={derived.isSignedUp} isRescheduling={derived.isRescheduling} alphabetical={alphabetical} />
            <EventConflictsNotice conflicts={page.event.myConflicts} />
            <RosterSlotSection event={page.event} eventId={page.eventId} roster={page.roster} rosterAssignments={derived.rosterAssignments}
                isAuthenticated={page.isAuthenticated} isSignedUp={derived.isSignedUp} userSignup={derived.userSignup}
                canManageRoster={derived.canManageRoster} canJoinSlot={!!derived.canJoinSlot} isRescheduling={derived.isRescheduling} isMMOGame={derived.isMMOGame} handlers={handlers} user={page.user} hubPrompt={hubPrompt} />
            <EventDetailFallbackSignup event={page.event} rosterAssignments={derived.rosterAssignments} isAuthenticated={page.isAuthenticated} isSignedUp={derived.isSignedUp}
                isCancelled={derived.isCancelled || derived.isRescheduling} onSignup={handlers.handleSignup} isPending={handlers.signup.isPending} />
            {!derived.rosterAssignments && derived.isRescheduling && <SignupsPausedNote />}
            {!derived.rosterAssignments && hubPrompt}
            {page.isAuthenticated && <GameServerStatusChip gameId={page.event.game?.id} />}
            {page.isAuthenticated && <EventCalendarLine event={page.event} isSignedUp={derived.isSignedUp && !derived.isCancelled} />}
            <EventDetailGameTimeWidget rosterAssignments={derived.rosterAssignments} isAuthenticated={page.isAuthenticated} event={page.event} roster={page.roster} />
            <EventDetailVoiceSection showVoiceRoster={voice.showVoiceRoster} voiceRoster={voice.voiceRoster} isAdHoc={voice.isAdHoc} event={page.event} eventStatus={voice.eventStatus} roster={page.roster} />
            <EventDetailRoster roster={page.roster} event={page.event} />
            <EventDiscussionSectionLazy event={page.event} enabled={page.isAuthenticated}
                signup={derived.canJoinSlot && !derived.isSignedUp && !derived.isEnded ? { onSignup: handlers.handleSignup, pending: handlers.signup.isPending } : undefined} />
            <ActivityTimeline entityType="event" entityId={page.eventId} />
            <PluginSlot name="event-detail:content-sections" context={{ contentInstances: page.event.contentInstances ?? [], eventId: page.eventId, gameSlug: page.event.game?.slug, characterId: derived.userSignup?.character?.id, guildId: page.event.guildId, rosterCharacters: page.roster?.signups.filter((s) => s.status !== 'departed').map((s) => s.character) }} />
        </>
    );
}

function EventDetailBody({ page, voice, bannerRef, isBannerCollapsed, derived, handlers, modals }: {
    page: PageState & { event: EventResponseDto }; voice: VoiceState; bannerRef: React.RefObject<HTMLDivElement | null>;
    isBannerCollapsed: boolean; derived: EventDetailDerived; handlers: EventDetailHandlers; modals: ModalState;
}) {
    return (
        <div className="event-detail-page">
            <EventDetailTopbar fromCalendar={page.fromCalendar} navState={page.navState} hasHistory={page.hasHistory} isAuthenticated={page.isAuthenticated}
                canManageRoster={derived.canManageRoster} isCancelled={derived.isCancelled} isEnded={derived.isEnded} eventId={page.eventId}
                recurrenceGroupId={page.event.recurrenceGroupId} onInvite={() => modals.setShowInviteModal(true)} onReschedule={() => modals.setShowRescheduleModal(true)}
                onCancel={() => modals.setShowCancelModal(true)} onDelete={handlers.requestDelete} onSeriesAction={modals.setSeriesAction} />
            <CancelledBanner event={page.event} isCancelled={derived.isCancelled} />
            <ReschedulingBanner event={page.event} isRescheduling={derived.isRescheduling} />
            <div ref={bannerRef}>
                <EventBanner title={page.event.title} game={page.event.game} startTime={page.event.startTime} endTime={page.event.endTime} creator={page.event.creator}
                    description={page.event.description} voiceChannelName={voice.voiceChannel?.name ?? null} voiceChannelUrl={voice.voiceChannel?.url ?? null}
                    voiceChannelOpensAt={voice.voiceChannel?.opensAt ?? null}
                    recurrenceGroupId={page.event.recurrenceGroupId} hub={page.event.hub} isRescheduling={derived.isRescheduling} />
            </div>
            {isBannerCollapsed && <EventBanner title={page.event.title} game={page.event.game} startTime={page.event.startTime} endTime={page.event.endTime} creator={page.event.creator} isRescheduling={derived.isRescheduling} isCollapsed />}
            <EventDetailBodySections page={page} voice={voice} derived={derived} handlers={handlers} />
            <EventDetailModals event={page.event} eventId={page.eventId} derived={derived} handlers={handlers} roster={page.roster} {...modals} />
        </div>
    );
}

export function EventDetailPage(): JSX.Element | null {
    const page = useEventDetailPageState();
    const voice = useEventDetailVoice(page.event, page.eventId, page.voiceChannelData);
    const { bannerRef, isBannerCollapsed } = useBannerCollapse(page.event);
    const derived = useEventDetailDerived(page.event, page.roster, page.rosterAssignments, page.user, page.isAuthenticated);
    const modals = useModalState();
    const handlers = useEventDetailHandlers(page.eventId, { canManageRoster: derived.canManageRoster, isAuthenticated: page.isAuthenticated, shouldShowCharacterModal: derived.shouldShowCharacterModal, pugs: page.pugs });

    if (page.detailError) {
        if (page.detailError instanceof SchemaValidationError || page.detailError.name === 'SchemaValidationError') {
            return <EventDetailSoftError onRetry={() => page.detailRefetch()} onBack={() => page.navigate('/calendar')} />;
        }
        return <EventDetailError message={page.detailError.message} onBack={() => page.navigate('/calendar')} />;
    }
    if (page.detailLoading) return <div className="event-detail-page"><EventDetailSkeleton /></div>;
    if (!page.event) return null;

    return <EventDetailBody page={page as PageState & { event: EventResponseDto }} voice={voice} bannerRef={bannerRef} isBannerCollapsed={isBannerCollapsed} derived={derived} handlers={handlers} modals={modals} />;
}
