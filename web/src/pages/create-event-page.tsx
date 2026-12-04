import { useMemo } from 'react';
import { useNavigate, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/use-auth';
import { useGameRegistry } from '../hooks/use-game-registry';
import { useEvent } from '../hooks/use-events';
import { CreateEventForm } from '../components/events/create-event-form';
import { usePluginsHydrated } from '../hooks/use-plugins';
import { useEventPlanPrefill, type EventPlanPrefill } from '../plugins/event-plan-prefill';
import { parsePositiveIntList, parseRosterPrefill, parseTitlePrefill, parseUuidList } from './create-event-prefill';

/**
 * Page for creating a new event.
 * Protected - redirects to events list if not authenticated.
 */
export function CreateEventPage() {
    const { isAuthenticated, isLoading } = useAuth();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { games: registryGames, isLoading: registryLoading } = useGameRegistry();

    const initialGame = useMemo(() => {
        const rawId = searchParams.get('gameId');
        if (!rawId) return null;
        const id = parseInt(rawId, 10);
        return registryGames.find((g) => g.id === id) ?? null;
    }, [searchParams, registryGames]);

    const initialStartTime = searchParams.get('startTime');
    const schedulingMatchId = searchParams.get('matchId') ? parseInt(searchParams.get('matchId')!, 10) : null;
    // ROK-1874: the poll's lineup, so the form can warn about a roster overflow.
    const rawLineupId = searchParams.get('lineupId');
    const parsedLineupId = rawLineupId ? parseInt(rawLineupId, 10) : NaN;
    const schedulingLineupId = Number.isFinite(parsedLineupId) ? parsedLineupId : null;
    // ROK-1893 P3 / ROK-1817: the hub preselected in the guild field.
    const initialGuildId = initialGuildFor(searchParams, initialGame !== null);
    // ROK-1371: post-event follow-up deep-link — links the new event back to the
    // ended event so the server fans out quick-sign-up DMs to its attendees.
    const followupForEventId = searchParams.get('followupForEventId') ? parseInt(searchParams.get('followupForEventId')!, 10) : null;
    // Prefill source for both follow-up paths: the button deep-link sets it
    // alongside followupForEventId, the poll lock-in resolves it from the
    // match. Client-side only — never submitted.
    const copyFromEventId = searchParams.get('copyFromEventId') ? parseInt(searchParams.get('copyFromEventId')!, 10) : null;
    const { data: copyFromEvent, isLoading: copyLoading, isError: copyFailed } = useEvent(copyFromEventId ?? 0);

    const plan = usePlanPrefill(searchParams, initialGame?.slug ?? null, initialGuildId);
    // ROK-2372: an LFG-born poll's lock-in pre-fills the instance name and roster shape (editable).
    const initialTitle = parseTitlePrefill(searchParams);
    const initialRoster = useMemo(() => parseRosterPrefill(searchParams), [searchParams]);

    const hasGameParam = !!searchParams.get('gameId');
    // The form seeds its state once, in a useState initializer — render it only
    // after the prefill source resolves, or it opens blank and never refills.
    // A failed fetch falls through to a blank form rather than blocking create.
    if (isLoading || (hasGameParam && registryLoading) || (copyFromEventId && copyLoading && !copyFailed) || plan.isLoading) return <PageSpinner />;
    if (!isAuthenticated) return <Navigate to="/events" replace />;

    return (
        <div className="py-8 px-4">
            <div className="max-w-2xl mx-auto">
                <BackButton onClick={() => navigate(-1)} label="Back" />
                <div className="mb-8">
                    <h1 className="text-3xl font-bold text-foreground mb-2">Create Event</h1>
                    <p className="text-muted">
                        {copyFromEvent
                            ? `Prefilled from "${copyFromEvent.title}" — pick a time and adjust anything you like`
                            : 'Set up a new gaming session for your community'}
                    </p>
                </div>
                <div className="bg-surface border border-edge-subtle rounded-xl p-6">
                    <CreateEventForm initialGame={initialGame} initialStartTime={initialStartTime} schedulingMatchId={schedulingMatchId} schedulingLineupId={schedulingLineupId} followupForEventId={followupForEventId} copyFromEvent={copyFromEvent ?? null} initialGuildId={initialGuildId}
                        initialInstances={plan.initialInstances} inviteCharacterIds={plan.inviteCharacterIds} inviteNames={plan.inviteNames}
                        initialTitle={initialTitle} initialRoster={initialRoster} />
                </div>
            </div>
        </div>
    );
}

/**
 * `?guildId=` as the form's initial guild (a poll lock-in, or "Schedule for
 * guild"). ROK-1817: a `gameId` that resolves to no game hides the Guild field,
 * so the tag would ride along unseen — drop it. A poll keeps its hub (shown by
 * InheritedHubLine, submitted by the server from the poll).
 */
function initialGuildFor(params: URLSearchParams, gameResolved: boolean): number | null {
    const guildId = parsePositiveInt(params.get('guildId'));
    if (params.get('gameId') && !gameResolved && !params.get('matchId')) return null;
    return guildId;
}

/**
 * ROK-2215 — a dungeon-plan link (`contentInstanceIds`, `inviteCharacterIds`),
 * resolved by whichever active plugin provides plan pre-fill (the WoW plugin);
 * with none active both params are ignored (L8). L3: the page waits for the
 * provider (the form seeds once); a failed fetch just drops the pre-fill.
 * On a cold load the plugin store starts as core-only, so a plan link also
 * waits for plugin hydration — otherwise the provider reads as off and the plan is lost.
 */
function usePlanPrefill(params: URLSearchParams, gameSlug: string | null, guildId: number | null): EventPlanPrefill {
    const rawInstances = params.get('contentInstanceIds');
    const rawInvites = params.get('inviteCharacterIds');
    const instanceIds = useMemo(() => parsePositiveIntList(rawInstances), [rawInstances]);
    const inviteCharacterIds = useMemo(() => parseUuidList(rawInvites), [rawInvites]);
    const instanceKind = parseInstanceKind(params.get('contentKind'));
    const request = useMemo(
        () => ({ gameSlug, guildId, instanceIds, inviteCharacterIds, ...(instanceKind ? { instanceKind } : {}) }),
        [gameSlug, guildId, instanceIds, inviteCharacterIds, instanceKind],
    );
    const plan = useEventPlanPrefill(request);
    const hydrated = usePluginsHydrated();
    const hasPlan = params.has('contentInstanceIds') || params.has('inviteCharacterIds');
    return { ...plan, isLoading: (hasPlan && !hydrated) || plan.isLoading };
}

/** ROK-2372 — `contentKind=raid|dungeon` (an LFG-born poll's catalogue), else null. */
function parseInstanceKind(raw: string | null): 'dungeon' | 'raid' | null {
    return raw === 'raid' || raw === 'dungeon' ? raw : null;
}

/** A positive integer query param, else null. */
function parsePositiveInt(raw: string | null): number | null {
    const n = raw ? parseInt(raw, 10) : NaN;
    return Number.isInteger(n) && n > 0 ? n : null;
}

function PageSpinner() {
    return (
        <div className="min-h-[50vh] flex items-center justify-center">
            <div className="w-8 h-8 border-4 border-dim border-t-emerald-500 rounded-full animate-spin" />
        </div>
    );
}

function BackButton({ onClick, label }: { onClick: () => void; label: string }) {
    return (
        <button type="button" onClick={onClick} className="flex items-center gap-2 text-muted hover:text-foreground transition-colors mb-6">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            {label}
        </button>
    );
}
