import type { IgdbGameDto, EventResponseDto, SeriesScope } from '@raid-ledger/contract';

export interface FormState {
    title: string;
    description: string;
    game: IgdbGameDto | null;
    eventTypeId: number | null;
    startDate: string;
    startTime: string;
    durationMinutes: number;
    customDuration: boolean;
    slotType: 'mmo' | 'generic';
    slotTank: number;
    slotHealer: number;
    slotDps: number;
    slotFlex: number;
    slotPlayer: number;
    maxAttendees: string;
    autoUnbench: boolean;
    recurrenceFrequency: '' | 'weekly' | 'biweekly' | 'monthly';
    recurrenceUntil: string;
    reminder15min: boolean;
    reminder1hour: boolean;
    reminder24hour: boolean;
    /** ROK-1352: per-event ephemeral-voice override. null = inherit series/global. */
    ephemeralVoiceEnabled: boolean | null;
    /** ROK-1386: lock the ephemeral channel to rostered members only. null = open. */
    privateVoice: boolean | null;
    selectedInstances: Record<string, unknown>[];
    /** ROK-1787/ROK-2071: hub the event shows on (any hub kind); null = none. Set via the Core `event-create:hub-field` slot. */
    guildId: number | null;
    titleIsAutoSuggested: boolean;
    descriptionIsAutoSuggested: boolean;
}

export interface FormErrors {
    title?: string;
    startDate?: string;
    startTime?: string;
    duration?: string;
    maxAttendees?: string;
    recurrenceUntil?: string;
}

export interface EventFormProps {
    event?: EventResponseDto;
    /** Series scope for bulk edit operations (ROK-429). */
    seriesScope?: SeriesScope | undefined;
    /** Pre-select a game when creating from lineup decided view (ROK-989). */
    initialGame?: { id: number; name: string; slug: string; coverUrl: string | null; playerCount?: { min: number; max: number } | null | undefined } | null | undefined;
    /** Pre-fill start time from scheduling poll slot (ROK-977). ISO datetime string. */
    initialStartTime?: string | null;
    /** Scheduling poll match to complete after event creation (ROK-977). */
    schedulingMatchId?: number | null;
    /** ROK-1874: lineup of that poll — lets the form re-read it and warn when the slot's yes-voters overflow the roster. */
    schedulingLineupId?: number | null;
    /** ROK-1893 P3: preselect this hub in the guild field (a hub poll's lock-in). Create mode only. */
    initialGuildId?: number | null;
    /** ROK-1371: ended event this create is a follow-up to. Threaded into the
     *  CreateEvent DTO (create mode only) so the server fans out sign-up DMs. */
    followupForEventId?: number | null;
    /** Event to prefill every configured field from (create mode only). Both
     *  follow-up paths pass the ended event here; purely client-side, never
     *  submitted. Distinct from `followupForEventId`, which is the server's
     *  fan-out signal and fires on the event path only. */
    copyFromEvent?: EventResponseDto | null;
    /** ROK-2215: instances a plan link pre-selects (create mode only). */
    initialInstances?: Record<string, unknown>[] | undefined;
    /** ROK-2215: plan characters whose owners are invited after create (create mode, not a lock-in). */
    inviteCharacterIds?: string[] | undefined;
    /** ROK-2215: the names the page resolved for `inviteCharacterIds`. */
    inviteNames?: { names: string[]; unresolved: number } | undefined;
    /** ROK-2372 (Q4): a poll lock-in's title pre-fill (its LFG instance name). Create mode only, editable. */
    initialTitle?: string | null | undefined;
    /** ROK-2372 (D6): a poll lock-in's roster pre-fill (its LFG instance's shape). Create mode only, editable. */
    initialRoster?: RosterPrefill | null | undefined;
}

/** ROK-2372: an mmo roster shape a poll lock-in pre-fills. */
export interface RosterPrefill { tank: number; healer: number; dps: number }

/** ROK-2372: what a poll lock-in pre-fills beyond the shared fields. */
export interface LockInPrefill { title?: string | null | undefined; roster?: RosterPrefill | null | undefined }

export const RECURRENCE_OPTIONS = [
    { value: '', label: 'Does not repeat' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'biweekly', label: 'Every 2 weeks' },
    { value: 'monthly', label: 'Monthly' },
] as const;

export const ERROR_FIELD_MAP: Record<string, string> = {
    title: 'title',
    startDate: 'startDate',
    startTime: 'startTime',
    maxAttendees: 'maxAttendees',
    recurrenceUntil: 'recurrenceUntil',
};
