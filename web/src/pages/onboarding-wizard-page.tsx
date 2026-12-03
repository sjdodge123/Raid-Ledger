import type { JSX } from 'react';
import { useState, useCallback, useMemo, useRef } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, isAdmin } from '../hooks/use-auth';
import { useCompleteOnboardingFte } from '../hooks/use-onboarding-fte';
import { useGameRegistry } from '../hooks/use-game-registry';
import { useUserHeartedGames } from '../hooks/use-user-profile';
import { toast } from '../lib/toast';
import { ConnectStep } from '../components/onboarding/connect-step';
import { SteamStep } from '../components/onboarding/steam-step';
import { DiscordJoinStep } from '../components/onboarding/discord-join-step';
import { GamesStep } from '../components/onboarding/games-step';
import { CharacterStep } from '../components/onboarding/character-step';
import { GameTimeStep } from '../components/onboarding/gametime-step';
import { ConnectionStep } from '../components/onboarding/connection-step';
import { AvatarThemeStep } from '../components/onboarding/avatar-theme-step';
import { CalendarStep } from '../components/onboarding/calendar-step';
import type { GameRegistryDto } from '@raid-ledger/contract';
import type { StepDef } from './onboarding-wizard/onboarding-types';
import { OnboardingBreadcrumbs } from './onboarding-wizard/OnboardingBreadcrumbs';
import { useConditionalStepFlags, type ConditionalStepFlags } from './onboarding-wizard/use-conditional-step-flags';
import { useResumeCalendar, useStepResume } from './onboarding-wizard/use-step-resume';
import { consumePendingPollShare } from '../lib/poll-share-redirect';
import { useEscapeLayer } from '../hooks/use-escape-layer';
import { useFocusTrap } from '../hooks/use-focus-trap';
import { useBodyScrollLock } from '../hooks/use-body-scroll-lock';

/**
 * Resolves hearted games against the game registry to find qualifying games.
 * `settled`: both queries answered, so no character step can still appear (ROK-2022 resume).
 */
function useQualifyingGames(userId: number | undefined): { games: GameRegistryDto[]; settled: boolean } {
    const { games: registryGames, isLoading: registryLoading } = useGameRegistry();
    const { data: heartedGamesData, isLoading: heartedLoading } = useUserHeartedGames(userId);
    const games = useMemo(() => {
        const hearted = heartedGamesData?.data ?? [];
        if (hearted.length === 0 || registryGames.length === 0) return [];
        const registryByName = new Map(registryGames.map((g) => [g.name.toLowerCase(), g]));
        return hearted
            .map((h) => registryByName.get(h.name.toLowerCase()))
            .filter((g): g is GameRegistryDto => !!g && g.hasRoles);
    }, [heartedGamesData, registryGames]);
    return { games, settled: !registryLoading && !heartedLoading };
}

type StepFlags = Omit<ConditionalStepFlags, 'settled'>;

/** Builds the ordered list of wizard steps from flags and qualifying games */
function buildSteps(
    { needsConnect, needsDiscordJoin, needsSteamConnect, needsCalendarConnect }: StepFlags,
    qualifyingGames: GameRegistryDto[], extraCharCounts: Record<string, number>,
): StepDef[] {
    const s: StepDef[] = [];
    if (needsConnect) s.push({ key: 'connect', label: 'Connect' });
    if (needsSteamConnect) s.push({ key: 'steam-connect', label: 'Steam' });
    s.push({ key: 'games', label: 'Games' });
    qualifyingGames.forEach((game) => {
        const total = 1 + (extraCharCounts[game.id] ?? 0);
        for (let j = 0; j < total; j++) {
            const displayName = game.shortName || game.name;
            s.push({
                key: `character-${game.id}-${j}`,
                label: total > 1 ? `${displayName} (${j + 1})` : displayName,
                registryGame: game, charIndex: j,
            });
        }
    });
    s.push({ key: 'gametime', label: 'Game Time' });
    // ROK-2022 (ruling Q1): after Game Time, so it never shifts step 0 while the overview loads.
    if (needsCalendarConnect) s.push({ key: 'calendar', label: 'Calendar' });
    s.push({ key: 'connection', label: 'Connection' });
    s.push({ key: 'avatar', label: 'Personalize' });
    if (needsDiscordJoin) s.push({ key: 'discord-join', label: 'Discord' });
    return s;
}

/**
 * The ordered step list for this user (conditional steps + one per character). `settled`: the
 * conditional steps are final. `resumeReady`: so are the character steps before Calendar, which
 * a `?resume=calendar` seek needs, or a late character step would push Calendar off the index.
 */
function useWizardSteps(
    user: { id: number; discordId: string } | null, extraCharCounts: Record<string, number>, resumeCalendar: boolean,
): { steps: StepDef[]; settled: boolean; resumeReady: boolean } {
    const { needsConnect, needsDiscordJoin, needsSteamConnect, needsCalendarConnect, settled } =
        useConditionalStepFlags(user, { resumeCalendar });
    const { games: qualifyingGames, settled: gamesSettled } = useQualifyingGames(user?.id);
    const steps = useMemo(
        () => buildSteps({ needsConnect, needsDiscordJoin, needsSteamConnect, needsCalendarConnect }, qualifyingGames, extraCharCounts),
        [needsConnect, needsDiscordJoin, needsSteamConnect, needsCalendarConnect, qualifyingGames, extraCharCounts],
    );
    return { steps, settled, resumeReady: settled && gamesSettled };
}

/** Navigation: go next with validation, go back */
function useNavCallbacks(
    stepValidatorRef: React.MutableRefObject<(() => boolean) | null>,
    setCurrentStep: React.Dispatch<React.SetStateAction<number>>,
    maxStep: number,
): { goNext: () => void; goSkip: () => void; goBack: () => void } {
    const goNext = useCallback(() => {
        if (stepValidatorRef.current && !stepValidatorRef.current()) return;
        stepValidatorRef.current = null;
        setCurrentStep((prev) => Math.min(prev + 1, maxStep));
    }, [maxStep, stepValidatorRef, setCurrentStep]);

    // Skip bypasses the step validator — otherwise it can't skip an invalid step.
    const goSkip = useCallback(() => {
        stepValidatorRef.current = null;
        goNext();
    }, [goNext, stepValidatorRef]);

    const goBack = useCallback(() => {
        setCurrentStep((prev) => Math.max(prev - 1, 0));
    }, [setCurrentStep]);

    return { goNext, goSkip, goBack };
}

/** Add/remove dynamic character steps */
function useCharacterStepActions(
    setExtraCharCounts: React.Dispatch<React.SetStateAction<Record<string, number>>>,
    setCurrentStep: React.Dispatch<React.SetStateAction<number>>,
): { addCharacterStep: (gameId: number) => void; removeCharacterStep: (gameId: number) => void } {
    const addCharacterStep = useCallback((gameId: number) => {
        setExtraCharCounts((prev) => ({ ...prev, [gameId]: (prev[gameId] ?? 0) + 1 }));
        setCurrentStep((prev) => prev + 1);
    }, [setExtraCharCounts, setCurrentStep]);

    const removeCharacterStep = useCallback((gameId: number) => {
        setExtraCharCounts((prev) => {
            const current = prev[gameId] ?? 0;
            if (current <= 0) return prev;
            return { ...prev, [gameId]: current - 1 };
        });
        setCurrentStep((prev) => Math.max(prev - 1, 0));
    }, [setExtraCharCounts, setCurrentStep]);

    return { addCharacterStep, removeCharacterStep };
}

/** Returns the post-onboarding redirect path (pending invite or calendar) */
function getPostOnboardingRedirect(): string {
    const pendingInvite = sessionStorage.getItem('invite_code');
    if (pendingInvite) {
        sessionStorage.removeItem('invite_code');
        return `/i/${pendingInvite}?claim=1`;
    }
    // ROK-1750 (D5): resume a private poll's share link after onboarding.
    return consumePendingPollShare() ?? '/calendar';
}

/**
 * Complete / Skip All failed (TDB:1993): stay on the wizard so the user can retry, and say so.
 * The stable id keeps repeated failures to one toast.
 */
function notifyCompleteFailed(): void {
    toast.error('Could not finish setup. Please try again.', { id: 'onboarding-complete-error' });
}

/** Completion callbacks: skip all and complete */
function useCompletionHandlers(completeOnboarding: ReturnType<typeof useCompleteOnboardingFte>): {
    handleSkipAll: () => void; handleComplete: () => void;
} {
    const navigate = useNavigate();
    const handleSkipAll = useCallback(() => {
        // Escape stays armed during a Complete: a second mutate would re-POST and drop Complete's onSuccess.
        if (completeOnboarding.isPending) return;
        completeOnboarding.mutate(undefined, {
            onSuccess: () => {
                toast.info('Setup skipped. You can update your profile anytime.');
                navigate(getPostOnboardingRedirect(), { replace: true });
            },
            onError: notifyCompleteFailed,
        });
    }, [completeOnboarding, navigate]);

    const handleComplete = useCallback(() => {
        completeOnboarding.mutate(undefined, {
            onSuccess: () => { navigate(getPostOnboardingRedirect(), { replace: true }); },
            onError: notifyCompleteFailed,
        });
    }, [completeOnboarding, navigate]);

    return { handleSkipAll, handleComplete };
}

/**
 * FTE Onboarding Wizard Page (ROK-219 redesign).
 * Step flow: Connect (conditional) -> Games -> Character x N -> Game Time ->
 * Calendar (conditional, ROK-2022) -> Connection -> Personalize
 * Centered modal overlay. All steps are skippable. Escape dismisses.
 * Re-runnable from settings via /onboarding?rerun=1. `?resume=calendar` (the
 * calendar OAuth return) opens on the Calendar step and also allows a rerun.
 */
export function OnboardingWizardPage(): JSX.Element | null {
    const [searchParams] = useSearchParams();
    const { user } = useAuth();
    const completeOnboarding = useCompleteOnboardingFte();
    const resumeCalendar = useResumeCalendar();
    const isRerun = searchParams.get('rerun') === '1' || resumeCalendar;
    const [currentStep, setCurrentStep] = useState(0);
    const [extraCharCounts, setExtraCharCounts] = useState<Record<string, number>>({});
    const stepValidatorRef = useRef<(() => boolean) | null>(null);
    const { steps, settled, resumeReady } = useWizardSteps(user ?? null, extraCharCounts, resumeCalendar);
    const ready = resumeCalendar ? resumeReady : settled;
    useStepResume(resumeCalendar, ready, steps, setCurrentStep);
    const { goNext, goSkip, goBack } = useNavCallbacks(stepValidatorRef, setCurrentStep, steps.length - 1);
    const { addCharacterStep, removeCharacterStep } = useCharacterStepActions(setExtraCharCounts, setCurrentStep);
    const { handleSkipAll, handleComplete } = useCompletionHandlers(completeOnboarding);
    useEscapeDismiss(handleSkipAll, ready);

    // TDB:982: once Complete / Skip All is in flight or done, its own navigate owns the redirect
    // (maybe an invite claim). The auth/me patch landing with it must not trip this one first.
    const shouldRedirect = !isRerun && !completeOnboarding.isPending && !completeOnboarding.isSuccess && ((user && isAdmin(user)) || user?.onboardingCompletedAt);
    if (shouldRedirect) return <Navigate to="/calendar" replace />;
    // Tech-debt [12]: the step list must be final before step 1 shows —
    // design-system §4.6, `null` while a gate query resolves.
    if (!ready) return null;

    return (
        <WizardShell currentStep={currentStep} steps={steps} isFinalStep={currentStep === steps.length - 1}
            onSkipAll={handleSkipAll} setCurrentStep={setCurrentStep}
            removeCharacterStep={removeCharacterStep} user={user ?? null}
            currentStepDef={steps[currentStep]} stepValidatorRef={stepValidatorRef}
            addCharacterStep={addCharacterStep} goBack={goBack} goNext={goNext} goSkip={goSkip}
            handleComplete={handleComplete} isPending={completeOnboarding.isPending} />
    );
}

/**
 * Dismiss wizard on Escape key — only once `enabled` (the step list has
 * settled). Hooks run before the `!settled` blank render, so without the
 * gate a stray Escape would skip onboarding before any step was shown.
 * The wizard is an overlay layer (ROK-1738): a dialog opened from a step
 * (Calendar's Apple connect) is the top layer, so its Escape closes only it.
 */
function useEscapeDismiss(onDismiss: () => void, enabled: boolean): void {
    useEscapeLayer(enabled, onDismiss);
}

/**
 * Full wizard dialog shell. ROK-2344 (UX audit D2): NOT a `Modal` — the wizard
 * is a full-screen route with its own header (step counter + Skip All, no ×),
 * breadcrumbs and footer, and its z-50 layer is what the Calendar step's
 * stacked sheets (`CalendarSheetsStacked`, ROK-2022) are lifted above. So the
 * frame stays and adopts the shared hooks instead: `useFocusTrap` (Tab wraps,
 * focus moves in, returns on leave), the ref-counted `useBodyScrollLock`, and
 * the Escape layer (`useEscapeDismiss`). A portalled stacked sheet keeps its
 * own Tab: the trap only wraps at the wizard's own first/last control.
 */
function WizardShell({ currentStep, steps, isFinalStep, onSkipAll, setCurrentStep, removeCharacterStep, user, currentStepDef, stepValidatorRef, addCharacterStep, goBack, goNext, goSkip, handleComplete, isPending }: {
    currentStep: number; steps: StepDef[]; isFinalStep: boolean; onSkipAll: () => void;
    setCurrentStep: (n: number) => void; removeCharacterStep: (gameId: number) => void;
    user: { avatar: string | null; displayName: string | null; username: string; discordId: string } | null;
    currentStepDef: StepDef | undefined; stepValidatorRef: React.MutableRefObject<(() => boolean) | null>;
    addCharacterStep: (gameId: number) => void; goBack: () => void; goNext: () => void; goSkip: () => void;
    handleComplete: () => void; isPending: boolean;
}): JSX.Element {
    const isCharacterStep = currentStepDef?.key.startsWith('character-') ?? false;
    const trapRef = useFocusTrap<HTMLDivElement>(true);
    useBodyScrollLock(true);
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
            <div ref={trapRef} className="relative w-full max-w-2xl mx-4 h-[90vh] flex flex-col bg-surface border border-edge/50 rounded-2xl shadow-2xl" role="dialog" aria-modal="true" aria-label="Onboarding wizard">
                <WizardHeader currentStep={currentStep} totalSteps={steps.length} isFinalStep={isFinalStep} onSkipAll={onSkipAll} isPending={isPending} />
                <OnboardingBreadcrumbs steps={steps} currentStep={currentStep} setCurrentStep={setCurrentStep} removeCharacterStep={removeCharacterStep} user={user} />
                <WizardContent currentStepDef={currentStepDef} isCharacterStep={isCharacterStep} stepValidatorRef={stepValidatorRef} addCharacterStep={addCharacterStep} removeCharacterStep={removeCharacterStep} />
                <WizardFooter isFirstStep={currentStep === 0} isFinalStep={isFinalStep} goBack={goBack} goNext={goNext} goSkip={goSkip} handleComplete={handleComplete} isPending={isPending} />
            </div>
        </div>
    );
}

/** Header with step counter and Skip All button (disabled while Complete / Skip All is in flight) */
function WizardHeader({ currentStep, totalSteps, isFinalStep, onSkipAll, isPending }: {
    currentStep: number; totalSteps: number; isFinalStep: boolean; onSkipAll: () => void; isPending: boolean;
}): JSX.Element {
    return (
        <div className="flex-shrink-0 border-b border-edge/30 px-6 py-4 flex items-center justify-between rounded-t-2xl">
            <div className="text-sm text-muted">Step {currentStep + 1} of {totalSteps}</div>
            {!isFinalStep && (
                <button type="button" onClick={onSkipAll} disabled={isPending} aria-busy={isPending || undefined}
                    className="text-sm text-muted enabled:hover:text-foreground transition-colors px-4 py-2.5 min-h-[44px] rounded-full enabled:hover:bg-edge/20 disabled:opacity-50 disabled:cursor-not-allowed">
                    {isPending ? 'Skipping…' : 'Skip All'}
                </button>
            )}
        </div>
    );
}

/** Scrollable step content area */
function WizardContent({ currentStepDef, isCharacterStep, stepValidatorRef, addCharacterStep, removeCharacterStep }: {
    currentStepDef: StepDef | undefined;
    isCharacterStep: boolean;
    stepValidatorRef: React.MutableRefObject<(() => boolean) | null>;
    addCharacterStep: (gameId: number) => void;
    removeCharacterStep: (gameId: number) => void;
}): JSX.Element {
    return (
        <div className="flex-1 overflow-y-auto px-6 pb-6">
            {currentStepDef?.key === 'connect' && <ConnectStep />}
            {currentStepDef?.key === 'steam-connect' && <SteamStep />}
            {currentStepDef?.key === 'discord-join' && <DiscordJoinStep />}
            {currentStepDef?.key === 'games' && <GamesStep />}
            {isCharacterStep && currentStepDef?.registryGame && (
                <CharacterStep
                    key={currentStepDef.key}
                    preselectedGame={currentStepDef.registryGame}
                    charIndex={currentStepDef.charIndex ?? 0}
                    onRegisterValidator={(fn) => { stepValidatorRef.current = fn; }}
                    onAddAnother={() => addCharacterStep(currentStepDef.registryGame!.id)}
                    onRemoveStep={() => removeCharacterStep(currentStepDef.registryGame!.id)}
                />
            )}
            {currentStepDef?.key === 'gametime' && <GameTimeStep />}
            {currentStepDef?.key === 'calendar' && <CalendarStep />}
            {currentStepDef?.key === 'connection' && <ConnectionStep />}
            {currentStepDef?.key === 'avatar' && <AvatarThemeStep />}
        </div>
    );
}

/** Sticky footer with navigation buttons */
function WizardFooter({ isFirstStep, isFinalStep, goBack, goNext, goSkip, handleComplete, isPending }: {
    isFirstStep: boolean; isFinalStep: boolean; goBack: () => void; goNext: () => void; goSkip: () => void;
    handleComplete: () => void; isPending: boolean;
}): JSX.Element {
    return (
        <div className="flex-shrink-0 border-t border-edge/30 px-6 py-4 flex gap-3 justify-center rounded-b-2xl">
            {!isFirstStep && (
                <button type="button" onClick={goBack} className="px-5 py-2.5 min-h-[44px] bg-panel hover:bg-overlay text-muted rounded-lg transition-colors text-sm">Back</button>
            )}
            {!isFinalStep && (
                <button type="button" onClick={goSkip} className="px-5 py-2.5 min-h-[44px] bg-panel hover:bg-overlay text-muted rounded-lg transition-colors text-sm">Skip</button>
            )}
            <button type="button" onClick={isFinalStep ? handleComplete : goNext} disabled={isFinalStep && isPending}
                className="px-6 py-2.5 min-h-[44px] bg-emerald-600 hover:bg-emerald-500 disabled:bg-overlay disabled:text-dim text-white font-semibold rounded-lg transition-colors text-sm">
                {isFinalStep ? (isPending ? 'Completing...' : 'Complete') : 'Next'}
            </button>
        </div>
    );
}
