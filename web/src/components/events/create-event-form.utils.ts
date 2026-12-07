import type { CreateEventDto, UpdateEventDto, RecurrenceDto, EventResponseDto, SlotConfigDto } from '@raid-ledger/contract';
import { TZDate } from '@date-fns/tz';
import { DURATION_PRESETS, MMO_DEFAULTS, GENERIC_DEFAULTS } from './shared/event-form-constants';
import type { FormState, FormErrors, LockInPrefill, RosterPrefill } from './create-event-form.types';

function getEditModeState(editEvent: EventResponseDto, resolved: string): FormState {
    const start = new Date(editEvent.startTime);
    const end = new Date(editEvent.endTime);
    const durationMinutes = Math.round((end.getTime() - start.getTime()) / 60000);
    const isPreset = DURATION_PRESETS.some((p) => p.minutes === durationMinutes);
    const startLocal = new Intl.DateTimeFormat('en-CA', { timeZone: resolved, year: 'numeric', month: '2-digit', day: '2-digit' }).format(start);
    const timeLocal = new Intl.DateTimeFormat('en-GB', { timeZone: resolved, hour: '2-digit', minute: '2-digit', hour12: false }).format(start);
    const sc = editEvent.slotConfig;
    return {
        title: editEvent.title, description: editEvent.description ?? '',
        game: editEvent.game ? { id: editEvent.game.id, name: editEvent.game.name, slug: editEvent.game.slug, coverUrl: editEvent.game.coverUrl } as FormState['game'] : null,
        eventTypeId: null, startDate: startLocal, startTime: timeLocal,
        durationMinutes, customDuration: !isPreset,
        slotType: sc?.type ?? 'generic',
        slotTank: sc?.tank ?? MMO_DEFAULTS.tank!, slotHealer: sc?.healer ?? MMO_DEFAULTS.healer!,
        slotDps: sc?.dps ?? MMO_DEFAULTS.dps!, slotFlex: 0,
        slotPlayer: sc?.player ?? GENERIC_DEFAULTS.player!,
        maxAttendees: editEvent.maxAttendees ? String(editEvent.maxAttendees) : '',
        autoUnbench: editEvent.autoUnbench ?? true,
        recurrenceFrequency: '', recurrenceUntil: '',
        reminder15min: editEvent.reminder15min ?? true,
        reminder1hour: editEvent.reminder1hour ?? false,
        reminder24hour: editEvent.reminder24hour ?? false,
        ephemeralVoiceEnabled: editEvent.ephemeralVoiceEnabled ?? null,
        privateVoice: editEvent.privateVoice ?? null,
        selectedInstances: (editEvent.contentInstances as Record<string, unknown>[]) ?? [],
        guildId: editEvent.guildId ?? null,
        titleIsAutoSuggested: false, descriptionIsAutoSuggested: false,
    };
}

function getDefaultState(): FormState {
    return {
        title: '', description: '', game: null, eventTypeId: null,
        startDate: '', startTime: '', durationMinutes: 120, customDuration: false,
        slotType: 'generic',
        slotTank: MMO_DEFAULTS.tank!, slotHealer: MMO_DEFAULTS.healer!,
        slotDps: MMO_DEFAULTS.dps!, slotFlex: 0,
        slotPlayer: GENERIC_DEFAULTS.player!,
        maxAttendees: '', autoUnbench: true,
        recurrenceFrequency: '', recurrenceUntil: '',
        reminder15min: true, reminder1hour: false, reminder24hour: false,
        ephemeralVoiceEnabled: null, privateVoice: null,
        selectedInstances: [], guildId: null, titleIsAutoSuggested: false, descriptionIsAutoSuggested: false,
    };
}

/**
 * Prefill state for a create-from-existing-event flow (post-event follow-up).
 * Carries every configured field forward — title, description, duration, slot
 * config, cap, reminders, voice, content instances — but deliberately NOT the
 * old start date/time, which the organizer is choosing fresh. Recurrence is
 * dropped for the same reason edit mode drops it: a new one-off, not a series.
 * The guild tag is dropped too (ROK-1787): only a guild editor may tag, and the
 * Guild field is hidden from everyone else, so an inherited tag would 403 a
 * non-editor's create with no way to clear it. Editors re-pick the guild.
 */
function getCopyModeState(copyFromEvent: EventResponseDto, resolved: string): FormState {
    return { ...getEditModeState(copyFromEvent, resolved), startDate: '', startTime: '', guildId: null };
}

export function getInitialState(
    editEvent: EventResponseDto | undefined,
    resolved: string,
    initialStartTime?: string | null,
    copyFromEvent?: EventResponseDto | null,
): FormState {
    const state = editEvent
        ? getEditModeState(editEvent, resolved)
        : copyFromEvent
          ? getCopyModeState(copyFromEvent, resolved)
          : getDefaultState();
    if (!editEvent && initialStartTime) {
        const d = new Date(initialStartTime);
        const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: resolved, year: 'numeric', month: '2-digit', day: '2-digit' });
        const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: resolved, hour: '2-digit', minute: '2-digit', hour12: false });
        state.startDate = dateFmt.format(d);
        state.startTime = timeFmt.format(d);
    }
    return state;
}

/** ROK-2372: an mmo roster pre-fill as form fields; max attendees = its total. */
export function rosterPrefillPatch(roster: RosterPrefill): Partial<FormState> {
    const total = roster.tank + roster.healer + roster.dps;
    return { slotType: 'mmo', slotTank: roster.tank, slotHealer: roster.healer, slotDps: roster.dps, slotFlex: 0, maxAttendees: String(total) };
}

/** ROK-2372 (D6, Q4): seed a fresh form's title and roster from a poll lock-in; absent parts keep the defaults. */
export function applyLockInPrefill(state: FormState, prefill: LockInPrefill): FormState {
    if (prefill.title) {
        state.title = prefill.title;
        state.titleIsAutoSuggested = false;
    }
    if (prefill.roster) Object.assign(state, rosterPrefillPatch(prefill.roster));
    return state;
}

function validateRecurrence(form: FormState, errors: FormErrors) {
    if (form.recurrenceFrequency && !form.recurrenceUntil) {
        errors.recurrenceUntil = 'End date is required for recurring events';
    } else if (form.recurrenceFrequency && form.recurrenceUntil && form.startDate) {
        if (new Date(form.recurrenceUntil) <= new Date(form.startDate)) {
            errors.recurrenceUntil = 'End date must be after start date';
        }
    }
}

export function validateForm(form: FormState): FormErrors {
    const errors: FormErrors = {};
    if (!form.title.trim()) errors.title = 'Title is required';
    else if (form.title.length > 200) errors.title = 'Title must be 200 characters or less';
    if (!form.startDate) errors.startDate = 'Start date is required';
    if (!form.startTime) errors.startTime = 'Start time is required';
    if (form.durationMinutes <= 0) errors.duration = 'Duration must be greater than 0';
    else if (form.durationMinutes > 1440) errors.duration = 'Duration cannot exceed 24 hours';
    if (form.maxAttendees !== '') {
        const max = parseInt(form.maxAttendees);
        if (isNaN(max) || max < 1) errors.maxAttendees = 'Must be a positive number';
    }
    validateRecurrence(form, errors);
    return errors;
}

export function buildSlotConfig(form: FormState): SlotConfigDto {
    if (form.slotType === 'mmo') {
        return { type: 'mmo', tank: form.slotTank, healer: form.slotHealer, dps: form.slotDps, flex: form.slotFlex };
    }
    return { type: 'generic', player: form.slotPlayer };
}

const MAX_RECURRENCE_INSTANCES = 52;

function advanceWeekly(current: Date, frequency: string): Date {
    const next = new Date(current);
    next.setUTCDate(next.getUTCDate() + (frequency === 'biweekly' ? 14 : 7));
    return next;
}

function advanceMonthly(current: Date, originalDay: number): Date {
    const next = new Date(current);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const intendedMonth = (current.getUTCMonth() + 1) % 12;
    if (next.getUTCMonth() !== intendedMonth) next.setUTCDate(0);
    if (next.getUTCDate() !== originalDay) {
        const testDate = new Date(next);
        testDate.setUTCDate(originalDay);
        if (testDate.getUTCMonth() === next.getUTCMonth()) next.setUTCDate(originalDay);
    }
    return next;
}

export function computeRecurrenceCount(frequency: string, startDate: string, untilDate: string): number {
    if (!frequency || !startDate || !untilDate) return 0;
    const start = new Date(startDate);
    const until = new Date(untilDate);
    if (until <= start) return 0;
    const originalDay = start.getUTCDate();
    let count = 1;
    let current = new Date(start);
    while (count < MAX_RECURRENCE_INSTANCES) {
        const next = frequency === 'monthly' ? advanceMonthly(current, originalDay) : advanceWeekly(current, frequency);
        if (next > until) break;
        count++; current = next;
    }
    return count;
}

export function formatDuration(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
}

/** Build the submit DTO for create/edit. ROK-1350: edit mode must send an
 *  explicit `gameId: null` to UNSET the game (UpdateEventDto is nullable;
 *  omitting the field leaves it unchanged). Create keeps `undefined` —
 *  CreateEventDto's gameId is optional, not nullable. */
/** Resolve the gameId to submit (ROK-1350).
 *  - Game picker cleared (`form.game` falsy) in edit mode → explicit `null` (UNSET).
 *  - Game still selected but registry id unresolved (useGameRegistry loading or
 *    lookup miss) → `undefined` so the field is OMITTED and the existing game is
 *    preserved — sending `null` here would silently wipe the event's game.
 *  - Create mode → `registryGameId ?? undefined` (CreateEventDto is not nullable). */
function gameIdForSubmit(
    form: FormState,
    registryGameId: number | null | undefined,
    isEditMode: boolean,
): number | null | undefined {
    if (!isEditMode) return registryGameId ?? undefined;
    if (!form.game) return null; // user explicitly cleared the picker
    return registryGameId ?? undefined; // selected but unresolved → preserve
}

/** ROK-1787: the guild tag to submit, as a spreadable fragment.
 *  - Create: only when a guild is picked (CreateEventDto.guildId is optional, not nullable).
 *    ROK-1893 P3: when that guild is the hub of the poll being locked in
 *    (`pollHubId`) it is omitted — the server inherits it (D16) without the
 *    Leader/Officer tag check, so a plain member who made the poll can lock it.
 *  - Edit: only when it changed — `null` clears the tag. An unchanged tag is
 *    omitted so an organizer who is no longer a guild editor can still save
 *    the event (the server re-checks edit rights on every guildId it receives). */
export function guildIdForSubmit(
    guildId: number | null,
    isEditMode: boolean,
    originalGuildId: number | null,
    pollHubId: number | null = null,
): { guildId?: number | null } {
    if (!isEditMode) {
        // From a hub poll (ROK-1893 P3): the poll's own hub is inherited server-side (omit);
        // clearing it sends an explicit null so the event is NOT tagged.
        if (guildId === null) return pollHubId === null ? {} : { guildId: null };
        return guildId === pollHubId ? {} : { guildId };
    }
    return guildId === originalGuildId ? {} : { guildId };
}

export function buildSubmitDto(
    form: FormState,
    resolved: string,
    registryGameId: number | null | undefined,
    isEditMode: boolean,
    followupForEventId?: number | null,
    originalGuildId: number | null = null,
    pollHubId: number | null = null,
): CreateEventDto | UpdateEventDto {
    const start = new TZDate(`${form.startDate}T${form.startTime}`, resolved);
    const end = new Date(start.getTime() + form.durationMinutes * 60 * 1000);
    let recurrence: RecurrenceDto | undefined;
    if (form.recurrenceFrequency) {
        recurrence = { frequency: form.recurrenceFrequency, until: new TZDate(`${form.recurrenceUntil}T23:59:59`, resolved).toISOString() };
    }
    return {
        title: form.title.trim(), description: form.description.trim() || undefined,
        gameId: gameIdForSubmit(form, registryGameId, isEditMode),
        startTime: start.toISOString(), endTime: end.toISOString(),
        slotConfig: buildSlotConfig(form), maxAttendees: form.maxAttendees ? parseInt(form.maxAttendees) : undefined,
        autoUnbench: form.autoUnbench, recurrence,
        contentInstances: form.selectedInstances.length > 0 ? form.selectedInstances : undefined,
        reminder15min: form.reminder15min, reminder1hour: form.reminder1hour, reminder24hour: form.reminder24hour,
        ephemeralVoiceEnabled: form.ephemeralVoiceEnabled,
        privateVoice: form.privateVoice,
        ...guildIdForSubmit(form.guildId, isEditMode, originalGuildId, pollHubId),
        // ROK-1371: create-only — links the new event to the ended event so the
        // server post-create hook fans out sign-up DMs. Omitted in edit mode.
        ...(!isEditMode && followupForEventId ? { followupForEventId } : {}),
    };
}
