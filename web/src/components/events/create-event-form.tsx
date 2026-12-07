import { useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from '../../lib/toast';
import type { CreateEventDto, UpdateEventDto, TemplateConfigDto, EventResponseDto, SeriesScope } from '@raid-ledger/contract';
import { guardBenchPick, useLockBenchPick, type BenchPick } from './use-bench-pick';
import { useCreateEventMutation } from './use-create-event-mutation';
import { useTimezoneStore } from '../../stores/timezone-store';
import { getTimezoneAbbr } from '../../lib/timezone-utils';
import { TZDate } from '@date-fns/tz';
import { useEventTemplates, useCreateTemplate, useDeleteTemplate } from '../../hooks/use-event-templates';
import { useWantToPlay } from '../../hooks/use-want-to-play';
import '../../pages/event-detail-page.css';
import { type SlotState } from './shared/event-form-constants';
import { GameDetailsSection } from './shared/game-details-section';
import { useRegistryGameId } from './shared/use-registry-game-id';
import { PluginSlot } from '../../plugins';
import { RosterSection } from './shared/roster-section';
import { RemindersSection } from './shared/reminders-section';
import { SchedulingOverflowNotice } from './scheduling-overflow-notice';
import { InheritedHubLine } from './inherited-hub-line';
import { InvitePreviewLine } from './invite-preview-line';
import type { FormState, FormErrors, EventFormProps, LockInPrefill, RosterPrefill } from './create-event-form.types';
import { ERROR_FIELD_MAP } from './create-event-form.types';
import { getInitialState, validateForm, buildSlotConfig, computeRecurrenceCount, buildSubmitDto, applyLockInPrefill, rosterPrefillPatch } from './create-event-form.utils';
import { FormSection, TemplatesBar, WhenSection, SaveTemplateBar, FormFooter } from './create-event-form-sections';

function loadTemplateIntoForm(config: TemplateConfigDto, setForm: React.Dispatch<React.SetStateAction<FormState>>) {
    setForm((prev) => ({
        ...prev,
        title: config.title ?? prev.title, description: config.description ?? prev.description,
        durationMinutes: config.durationMinutes ?? prev.durationMinutes,
        slotType: config.slotConfig?.type ?? prev.slotType,
        slotTank: config.slotConfig?.tank ?? prev.slotTank, slotHealer: config.slotConfig?.healer ?? prev.slotHealer,
        slotDps: config.slotConfig?.dps ?? prev.slotDps, slotFlex: 0,
        slotPlayer: config.slotConfig?.player ?? prev.slotPlayer,
        maxAttendees: config.maxAttendees ? String(config.maxAttendees) : prev.maxAttendees,
        autoUnbench: config.autoUnbench ?? prev.autoUnbench,
        recurrenceFrequency: config.recurrence?.frequency ?? prev.recurrenceFrequency,
        titleIsAutoSuggested: false, descriptionIsAutoSuggested: false,
    }));
    toast.success('Template loaded');
}

function useEndTimePreview(startDate: string, startTime: string, durationMinutes: number, resolved: string) {
    return useMemo(() => {
        if (!startDate || !startTime || durationMinutes <= 0) return null;
        const start = new TZDate(`${startDate}T${startTime}`, resolved);
        const end = new Date(start.getTime() + durationMinutes * 60 * 1000);
        return new TZDate(end, resolved).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: resolved });
    }, [startDate, startTime, durationMinutes, resolved]);
}

function useTemplateActions(form: FormState) {
    const [saveTemplateName, setSaveTemplateName] = useState('');
    const [showSaveTemplate, setShowSaveTemplate] = useState(false);
    const { data: templatesData } = useEventTemplates();
    const createTemplateMutation = useCreateTemplate();
    const deleteTemplateMutation = useDeleteTemplate();

    function saveTemplate() {
        if (!saveTemplateName.trim()) return;
        const config: TemplateConfigDto = {
            title: form.title || undefined, description: form.description || undefined,
            durationMinutes: form.durationMinutes, slotConfig: buildSlotConfig(form),
            maxAttendees: form.maxAttendees ? parseInt(form.maxAttendees) : undefined,
            autoUnbench: form.autoUnbench,
        };
        createTemplateMutation.mutate(
            { name: saveTemplateName.trim(), config },
            { onSuccess: () => { setShowSaveTemplate(false); setSaveTemplateName(''); } },
        );
    }

    return {
        templates: templatesData?.data ?? [],
        saveTemplateName, setSaveTemplateName,
        showSaveTemplate, setShowSaveTemplate,
        createTemplateMutation, deleteTemplateMutation,
        saveTemplate,
    };
}

function submitForm(form: FormState, _errors: FormErrors, setErrors: React.Dispatch<React.SetStateAction<FormErrors>>,
    resolved: string, registryGameId: number | null | undefined,
    mutate: (dto: CreateEventDto | UpdateEventDto) => void, isEditMode: boolean,
    followupForEventId?: number | null, originalGuildId: number | null = null, pollHubId: number | null = null,
    isBlocked: () => boolean = () => false) {
    const validationErrors = validateForm(form);
    setErrors(validationErrors);
    const [firstErrorKey] = Object.keys(validationErrors);
    if (firstErrorKey !== undefined) {
        const fieldId = ERROR_FIELD_MAP[firstErrorKey];
        if (fieldId) document.getElementById(fieldId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }
    // ROK-2025: the bench pick is checked after the fields, so every field error shows with it.
    if (isBlocked()) return;
    mutate(buildSubmitDto(form, resolved, registryGameId, isEditMode, followupForEventId, originalGuildId, pollHubId));
}

function useCreateEventFormState(
    editEvent?: EventResponseDto, seriesScope?: SeriesScope,
    initialGame?: EventFormProps['initialGame'], initialStartTime?: string | null,
    schedulingMatchId?: number | null, copyFromEvent?: EventResponseDto | null,
    initialGuildId: number | null = null, schedulingLineupId?: number | null,
    initialInstances?: Record<string, unknown>[], inviteCharacterIds: string[] = [],
    lockInPrefill: LockInPrefill = {},
) {
    const resolved = useTimezoneStore((s) => s.resolved);
    const tzAbbr = getTimezoneAbbr(resolved);
    const [form, setForm] = useState<FormState>(() => {
        const state = getInitialState(editEvent, resolved, initialStartTime, copyFromEvent);
        // ROK-1893 P3: a hub poll's lock-in preselects its hub.
        if (!editEvent && initialGuildId !== null) state.guildId = initialGuildId;
        // ROK-2215: a plan link's dungeon.
        if (!editEvent && initialInstances?.length) state.selectedInstances = initialInstances;
        // ROK-2372: an LFG-born poll's lock-in — its instance name and roster shape.
        if (!editEvent) applyLockInPrefill(state, lockInPrefill);
        if (!editEvent && initialGame) {
            state.game = initialGame as FormState['game'];
            // A copy source already carries the previous event's own slot count
            // and cap — the game-wide default must not overwrite them.
            if (initialGame.playerCount?.max && !copyFromEvent) {
                state.slotPlayer = initialGame.playerCount.max;
                if (!state.maxAttendees) state.maxAttendees = String(initialGame.playerCount.max);
            }
        }
        return state;
    });
    const [errors, setErrors] = useState<FormErrors>({});
    // ROK-2215: plan invites ride a plain create only; "Don't invite" empties them.
    const [inviteIds, setInviteIds] = useState<string[]>(() => (!editEvent && !schedulingMatchId ? inviteCharacterIds : []));
    const registryGameId = useRegistryGameId(form.game);
    const { count: interestCount, isLoading: interestLoading } = useWantToPlay(form.game?.id ?? undefined);
    // ROK-2025: on a lock-in the organizer picks who goes to the bench.
    const bench = useLockBenchPick(!editEvent && schedulingLineupId && schedulingMatchId && initialStartTime ? { lineupId: schedulingLineupId, matchId: schedulingMatchId, startTime: initialStartTime } : null, form);
    const mutation = useCreateEventMutation({ isEditMode: !!editEvent, editEventId: editEvent?.id, seriesScope, schedulingMatchId, schedulingLineupId, schedulingStartTime: initialStartTime, benchUserIds: bench.benchUserIds, inviteCharacterIds: inviteIds });
    const tpl = useTemplateActions(form);
    const endTimePreview = useEndTimePreview(form.startDate, form.startTime, form.durationMinutes, resolved);
    const recurrenceCount = useMemo(() => computeRecurrenceCount(form.recurrenceFrequency, form.startDate, form.recurrenceUntil), [form.recurrenceFrequency, form.startDate, form.recurrenceUntil]);

    function updateField<K extends keyof FormState>(field: K, value: FormState[K]) {
        setForm((prev) => ({ ...prev, [field]: value }));
        if (field in errors) setErrors((prev) => ({ ...prev, [field]: undefined }));
    }

    return { form, setForm, errors, setErrors, bench, registryGameId, interestCount, interestLoading, mutation, tpl, endTimePreview, recurrenceCount, updateField, resolved, tzAbbr, inviteIds, setInviteIds };
}

export function CreateEventForm({ event: editEvent, seriesScope, initialGame, initialStartTime, schedulingMatchId, schedulingLineupId, followupForEventId, copyFromEvent, initialGuildId, initialInstances, inviteCharacterIds, inviteNames, initialTitle, initialRoster }: EventFormProps = {}) {
    const isEditMode = !!editEvent;
    const navigate = useNavigate();
    const s = useCreateEventFormState(editEvent, seriesScope, initialGame, initialStartTime, schedulingMatchId, copyFromEvent, initialGuildId ?? null, schedulingLineupId, initialInstances, inviteCharacterIds, { title: initialTitle, roster: initialRoster });
    // ROK-1893 P3: the hub of the poll being locked in (its guildId deep-link param).
    const pollHubId = schedulingMatchId != null ? initialGuildId ?? null : null;

    return (
        <form noValidate onSubmit={(e) => { e.preventDefault(); submitForm(s.form, s.errors, s.setErrors, s.resolved, s.registryGameId, s.mutation.mutate, isEditMode, followupForEventId, editEvent?.guildId ?? null, pollHubId, () => guardBenchPick(s.bench)); }} className="space-y-4 sm:space-y-8">
            <TemplatesBar templates={s.tpl.templates} onLoad={(c) => loadTemplateIntoForm(c, s.setForm)} onDelete={(id) => s.tpl.deleteTemplateMutation.mutate(id)} />
            <GameContentSection form={s.form} setForm={s.setForm} errors={s.errors} setErrors={s.setErrors}
                registryGameId={s.registryGameId} isEditMode={isEditMode} interestCount={s.interestCount} interestLoading={s.interestLoading} pollHubId={pollHubId}
                planPrefill={!isEditMode && !copyFromEvent && (initialInstances?.length ?? 0) > 0} rosterPrefill={isEditMode ? null : initialRoster ?? null} />
            <div className="border-t border-edge-subtle" />
            <WhenSection form={s.form} errors={s.errors} isEditMode={isEditMode} tzAbbr={s.tzAbbr}
                endTimePreview={s.endTimePreview} recurrenceCount={s.recurrenceCount} updateField={s.updateField} setErrors={s.setErrors} />
            <div className="border-t border-edge-subtle" />
            <RosterFormSection form={s.form} errors={s.errors} updateField={s.updateField} setErrors={s.setErrors} bench={s.bench} />
            <div className="border-t border-edge-subtle" />
            <RemindersFormSection form={s.form} updateField={s.updateField} />
            <div className="border-t border-edge-subtle" />
            <SaveTemplateBar show={s.tpl.showSaveTemplate} name={s.tpl.saveTemplateName} isPending={s.tpl.createTemplateMutation.isPending}
                onNameChange={s.tpl.setSaveTemplateName} onSave={s.tpl.saveTemplate}
                onClose={() => { s.tpl.setShowSaveTemplate(false); s.tpl.setSaveTemplateName(''); }} />
            {s.inviteIds.length > 0 && (
                <InvitePreviewLine names={inviteNames?.names ?? []} unresolved={inviteNames?.unresolved ?? s.inviteIds.length} onRemove={() => s.setInviteIds([])} />
            )}
            <FormFooter isEditMode={isEditMode} isPending={s.mutation.isPending}
                onShowSaveTemplate={() => s.tpl.setShowSaveTemplate(true)} onCancel={() => navigate('/events')} />
        </form>
    );
}

/** ROK-2071: the Core "Hub" picker (any hub kind the viewer may tag; was the WoW Guild field of ROK-1787). */
function HubFieldSlot({ gameId, guildId, setForm, dropUnlisted }: {
    gameId: number | null; guildId: number | null; setForm: React.Dispatch<React.SetStateAction<FormState>>;
    /** ROK-1817: create mode — the picker clears a guild the viewer cannot edit. */
    dropUnlisted: boolean;
}) {
    const onGuildChange = useCallback((next: number | null) => setForm((prev) => ({ ...prev, guildId: next })), [setForm]);
    return <PluginSlot name="event-create:hub-field" context={{ gameId, guildId, onGuildChange, dropUnlisted }} />;
}

function GameContentSection({ form, setForm, errors, setErrors, registryGameId, isEditMode, interestCount, interestLoading, pollHubId, planPrefill, rosterPrefill }: {
    form: FormState; setForm: React.Dispatch<React.SetStateAction<FormState>>;
    registryGameId: number | null | undefined;
    errors: FormErrors; setErrors: React.Dispatch<React.SetStateAction<FormErrors>>;
    isEditMode: boolean;
    interestCount: number; interestLoading: boolean;
    /** ROK-1893 P3: the hub a poll lock-in inherits (null = none). */
    pollHubId: number | null;
    /** ROK-2215: a fresh plan-prefilled dungeon — its auto-picked type applies the type's defaults. */
    planPrefill: boolean;
    /** ROK-2372: a lock-in's roster shape outranks the auto-matched type's defaults (a manual type pick still applies them). */
    rosterPrefill: RosterPrefill | null;
}) {
    const onEventTypeIdChange = useCallback((id: number | null) => setForm((prev) => ({ ...prev, eventTypeId: id })), [setForm]);
    const onEventTypeDefaults = useCallback((defaults: Partial<SlotState>) => setForm((prev) => ({ ...prev, ...defaults })), [setForm]);
    const onAutoMatchDefaults = useCallback((defaults: Partial<SlotState>) => setForm((prev) => ({ ...prev, ...defaults, ...(rosterPrefill ? rosterPrefillPatch(rosterPrefill) : {}) })), [setForm, rosterPrefill]);

    return (
        <FormSection title="Game & Content">
            <GameDetailsSection
                game={form.game} eventTypeId={form.eventTypeId} title={form.title} description={form.description}
                selectedInstances={form.selectedInstances} titleIsAutoSuggested={form.titleIsAutoSuggested}
                descriptionIsAutoSuggested={form.descriptionIsAutoSuggested} titleError={errors.title}
                titleInputId="title" eventTypeSelectId="eventType" showEventType={!isEditMode}
                onGameChange={(game) => setForm((prev) => {
                    // ROK-1787: a guild belongs to one game — a game change drops the tag.
                    const updates: Partial<typeof prev> = { game, titleIsAutoSuggested: prev.titleIsAutoSuggested, guildId: null };
                    if (game?.playerCount?.max) {
                        updates.slotPlayer = game.playerCount.max;
                        if (!prev.maxAttendees) updates.maxAttendees = String(game.playerCount.max);
                    }
                    return { ...prev, ...updates };
                })}
                onEventTypeIdChange={onEventTypeIdChange}
                onTitleChange={(title, isAuto) => { setForm((prev) => ({ ...prev, title, titleIsAutoSuggested: isAuto })); if (!isAuto && errors.title) setErrors((prev) => { const next = { ...prev }; delete next.title; return next; }); }}
                onDescriptionChange={(description, isAuto) => setForm((prev) => ({ ...prev, description, descriptionIsAutoSuggested: isAuto }))}
                onSelectedInstancesChange={(instances) => setForm((prev) => ({ ...prev, selectedInstances: instances }))}
                onEventTypeDefaults={onEventTypeDefaults} autoMatchAppliesDefaults={planPrefill} onAutoMatchDefaults={onAutoMatchDefaults} autoMatchPlayerCount={rosterPrefill ? rosterPrefill.tank + rosterPrefill.healer + rosterPrefill.dps : null}
                interestCount={interestCount} interestLoading={interestLoading}
                slotBetween={<><div className="border-t border-edge-subtle -mx-0" /><h3 className="text-sm font-semibold text-muted uppercase tracking-wider">Details</h3></>}
            />
            {/* ROK-1893 P3: an inherited hub is shown (and clearable) here — the Hub picker hides it from plain members. */}
            {pollHubId !== null && form.guildId === pollHubId
                ? <InheritedHubLine hubId={pollHubId} onRemove={() => setForm((prev) => ({ ...prev, guildId: null }))} />
                : <HubFieldSlot gameId={registryGameId ?? null} guildId={form.guildId} setForm={setForm} dropUnlisted={!isEditMode} />}
        </FormSection>
    );
}

function RosterFormSection({ form, errors, updateField, setErrors, bench }: {
    form: FormState; errors: FormErrors; bench: BenchPick;
    updateField: <K extends keyof FormState>(field: K, value: FormState[K]) => void;
    setErrors: React.Dispatch<React.SetStateAction<FormErrors>>;
}) {
    return (
        <FormSection title="Roster">
            <RosterSection
                slotType={form.slotType} slotTank={form.slotTank} slotHealer={form.slotHealer}
                slotDps={form.slotDps} slotPlayer={form.slotPlayer}
                maxAttendees={form.maxAttendees} autoUnbench={form.autoUnbench}
                maxAttendeesError={errors.maxAttendees} maxAttendeesId="maxAttendees"
                onSlotTypeChange={(v) => updateField('slotType', v)} onSlotTankChange={(v) => updateField('slotTank', v)}
                onSlotHealerChange={(v) => updateField('slotHealer', v)} onSlotDpsChange={(v) => updateField('slotDps', v)}
                onSlotPlayerChange={(v) => updateField('slotPlayer', v)}
                onMaxAttendeesChange={(v) => { updateField('maxAttendees', v); setErrors((prev) => { const next = { ...prev }; delete next.maxAttendees; return next; }); }}
                onAutoUnbenchChange={(v) => updateField('autoUnbench', v)}
            />
            <SchedulingOverflowNotice bench={bench} />
        </FormSection>
    );
}

function RemindersFormSection({ form, updateField }: {
    form: FormState; updateField: <K extends keyof FormState>(field: K, value: FormState[K]) => void;
}) {
    return (
        <FormSection title="Reminders">
            <RemindersSection
                reminder15min={form.reminder15min} reminder1hour={form.reminder1hour} reminder24hour={form.reminder24hour}
                onReminder15minChange={(v) => updateField('reminder15min', v)}
                onReminder1hourChange={(v) => updateField('reminder1hour', v)}
                onReminder24hourChange={(v) => updateField('reminder24hour', v)}
            />
        </FormSection>
    );
}



