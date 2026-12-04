import { useMemo, useEffect, useRef, useCallback } from 'react';
import type { IgdbGameDto, EventTypeDto } from '@raid-ledger/contract';
import { GameSearchInput } from '../game-search-input';
import { useGameRegistry, useEventTypes } from '../../../hooks/use-game-registry';
import { PluginSlot } from '../../../plugins';
import { getContentType } from '../../../lib/event-content-type';
import { applyEventTypeDefaults, type SlotState } from './event-form-constants';
import { Field } from '../../ui/field';
import { Input } from '../../ui/input';
import { Select } from '../../ui/select';
import { Textarea } from '../../ui/textarea';

export interface GameDetailsSectionProps {
    game: IgdbGameDto | null;
    eventTypeId: number | null;
    title: string;
    description: string;
    selectedInstances: Record<string, unknown>[];
    titleIsAutoSuggested: boolean;
    descriptionIsAutoSuggested: boolean;
    titleError?: string | undefined;
    titleInputId?: string;
    eventTypeSelectId?: string;
    showEventType?: boolean;
    onGameChange: (game: IgdbGameDto | null) => void;
    onEventTypeIdChange: (id: number | null) => void;
    onTitleChange: (title: string, isAutoSuggested: boolean) => void;
    onDescriptionChange: (description: string, isAutoSuggested: boolean) => void;
    onSelectedInstancesChange: (instances: Record<string, unknown>[]) => void;
    onEventTypeDefaults?: (defaults: Partial<SlotState>) => void;
    /** ROK-2215: a fresh plan prefill — the auto-matched type also applies its defaults, like a manual pick. */
    autoMatchAppliesDefaults?: boolean;
    /** ROK-2372: overrides `onEventTypeDefaults` for the auto-match only (a lock-in's roster outranks the type's). */
    onAutoMatchDefaults?: (defaults: Partial<SlotState>) => void;
    /** ROK-2372: the pre-fill's group size — picks the same-size type when the instance carries no `maxPlayers`. */
    autoMatchPlayerCount?: number | null;
    interestCount?: number;
    interestLoading?: boolean;
    slotBetween?: React.ReactNode;
}

function useRegistryLookup(game: IgdbGameDto | null) {
    const { games: registryGames } = useGameRegistry();
    const gameName = game?.name;
    const gameSlug = game?.slug;
    return useMemo(() => {
        if (!gameName && !gameSlug) return undefined;
        return registryGames.find(
            (g) => (gameName && g.name.toLowerCase() === gameName.toLowerCase()) || g.slug === gameSlug,
        );
    }, [gameName, gameSlug, registryGames]);
}

function useTitleSuggestion(selectedEventType: { name?: string; defaultPlayerCap?: number | null } | undefined, game: IgdbGameDto | null, selectedInstances: Record<string, unknown>[]) {
    const etName = selectedEventType?.name;
    const etCap = selectedEventType?.defaultPlayerCap;
    const gName = game?.name;
    return useCallback((): string => {
        if (selectedInstances.length > 0 && etName) {
            const names = selectedInstances.map((i) => (i.shortName as string) || (i.name as string) || '');
            const suffix = etCap ? ` ${etCap} man` : '';
            return `${names.join(' + ')}${suffix}`;
        }
        if (etName && gName) return `${etName} \u2014 ${gName}`;
        if (gName) return gName;
        return '';
    }, [etName, etCap, gName, selectedInstances]);
}

function useDescriptionSuggestion(selectedInstances: Record<string, unknown>[]) {
    return useCallback((): string => {
        if (selectedInstances.length === 0) return '';
        const levels = selectedInstances
            .map((i) => ({ min: i.minimumLevel as number | undefined, max: (i.maximumLevel ?? i.minimumLevel) as number | undefined }))
            .filter((l): l is { min: number; max: number } => l.min != null);
        if (levels.length === 0) return '';
        const overlapMin = Math.max(...levels.map((l) => l.min));
        const overlapMax = Math.min(...levels.map((l) => l.max));
        if (overlapMin > overlapMax) {
            return `Level ${Math.min(...levels.map((l) => l.min))}-${Math.max(...levels.map((l) => l.max))} suggested`;
        }
        if (overlapMin === overlapMax) return `Level ${overlapMin} suggested`;
        return `Level ${overlapMin}-${overlapMax} suggested`;
    }, [selectedInstances]);
}

function useAutoFill(props: {
    computeSuggestion: () => string; computeDescSuggestion: () => string;
    title: string; description: string; titleIsAutoSuggested: boolean; descriptionIsAutoSuggested: boolean;
    onTitleChange: (v: string, auto: boolean) => void; onDescriptionChange: (v: string, auto: boolean) => void;
}) {
    const prevSuggestionRef = useRef('');
    const prevDescSuggestionRef = useRef('');

    useEffect(() => {
        const newSuggestion = props.computeSuggestion();
        const newDescSuggestion = props.computeDescSuggestion();

        if (newSuggestion && (props.titleIsAutoSuggested || props.title === '' || props.title === prevSuggestionRef.current)) {
            props.onTitleChange(newSuggestion, true);
        }
        prevSuggestionRef.current = newSuggestion;

        if (newDescSuggestion && (props.descriptionIsAutoSuggested || props.description === '' || props.description === prevDescSuggestionRef.current)) {
            props.onDescriptionChange(newDescSuggestion, true);
        }
        prevDescSuggestionRef.current = newDescSuggestion;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.computeSuggestion, props.computeDescSuggestion]);
}

function InterestStat({ game, interestCount, interestLoading }: { game: IgdbGameDto | null; interestCount?: number | undefined; interestLoading?: boolean | undefined }) {
    if (!game || interestLoading || interestCount == null || interestCount <= 0) return null;
    return (
        <p className="text-xs text-muted -mt-2">
            <span className="text-success font-medium">{interestCount}</span> player{interestCount !== 1 ? 's' : ''} interested
        </p>
    );
}

const EVENT_TYPE_HINT = 'Auto-fills duration and roster slots based on content type';
const AUTO_SUGGESTED_HINT = 'Auto-suggested from your selections';

function EventTypeDropdown({ eventTypeSelectId, eventTypeId, eventTypes, onEventTypeChange }: {
    eventTypeSelectId: string; eventTypeId: number | null;
    eventTypes: Array<{ id: number; name: string; defaultPlayerCap?: number | null }>;
    onEventTypeChange: (raw: string) => void;
}) {
    return (
        <Field id={eventTypeSelectId} label="Event Type" hint={EVENT_TYPE_HINT}>
            <Select value={eventTypeId != null ? String(eventTypeId) : 'custom'} onChange={(e) => onEventTypeChange(e.target.value)}>
                <option value="custom">Custom</option>
                {eventTypes.map((et) => (
                    <option key={et.id} value={et.id}>{et.name}{et.defaultPlayerCap ? ` (${et.defaultPlayerCap}-player)` : ''}</option>
                ))}
            </Select>
        </Field>
    );
}

/** Title: the form's first native `required` control — the <form>s are `noValidate` so the inline error wins. */
function TitleField({ titleInputId, title, titleError, titleIsAutoSuggested, placeholder, onTitleChange }: {
    titleInputId: string; title: string; titleError?: string | undefined; titleIsAutoSuggested: boolean;
    placeholder: string; onTitleChange: (v: string, auto: boolean) => void;
}) {
    return (
        <Field id={titleInputId} label="Event Title" required error={titleError}
            hint={titleIsAutoSuggested ? AUTO_SUGGESTED_HINT : undefined}>
            <Input type="text" required value={title} onChange={(e) => onTitleChange(e.target.value, false)}
                placeholder={placeholder} maxLength={200} />
        </Field>
    );
}

function DescriptionField({ titleInputId, description, descriptionIsAutoSuggested, placeholder, onDescriptionChange }: {
    titleInputId: string; description: string; descriptionIsAutoSuggested: boolean;
    placeholder: string; onDescriptionChange: (v: string, auto: boolean) => void;
}) {
    return (
        <Field id={`${titleInputId}-description`} label="Description"
            hint={descriptionIsAutoSuggested ? AUTO_SUGGESTED_HINT : undefined}>
            <Textarea value={description} onChange={(e) => onDescriptionChange(e.target.value, false)}
                placeholder={placeholder} maxLength={2000} rows={3} resize="none" />
        </Field>
    );
}

function inferContentType(
    selectedEventType: { slug: string } | undefined,
    selectedInstances: Record<string, unknown>[],
): 'dungeon' | 'raid' | null {
    if (selectedEventType?.slug) return getContentType(selectedEventType.slug);
    if (selectedInstances.length > 0) {
        return (selectedInstances[0]?.category as 'dungeon' | 'raid' | undefined) ?? null;
    }
    return null;
}

/**
 * ROK-2372: the event type for a pre-selected instance — of the instance's category,
 * the one whose cap matches its size (instance `maxPlayers`, else the pre-fill's group
 * size), so a 40-player raid gets "40-Man Raid", not the first raid type; else the first.
 */
function pickAutoMatchType(eventTypes: EventTypeDto[], instance: Record<string, unknown> | undefined, playerCount: number | null): EventTypeDto | undefined {
    const category = instance?.category;
    if (typeof category !== 'string') return undefined;
    const candidates = eventTypes.filter((et) => getContentType(et.slug) === category);
    const maxPlayers = instance?.maxPlayers;
    const size = typeof maxPlayers === 'number' ? maxPlayers : playerCount;
    return candidates.find((et) => size != null && et.defaultPlayerCap === size) ?? candidates[0];
}

/**
 * Auto-set eventTypeId from existing content instances (edit mode, plan prefill).
 * `onDefaults` (fresh plan prefill only) also applies the matched type's defaults.
 */
function useAutoMatchEventType(
    eventTypeId: number | null,
    selectedInstances: Record<string, unknown>[],
    eventTypes: EventTypeDto[],
    onEventTypeIdChange: (id: number | null) => void,
    onDefaults?: (defaults: Partial<SlotState>) => void,
    playerCount: number | null = null,
) {
    useEffect(() => {
        if (eventTypeId !== null || selectedInstances.length === 0 || eventTypes.length === 0) return;
        const match = pickAutoMatchType(eventTypes, selectedInstances[0], playerCount);
        if (!match) return;
        onEventTypeIdChange(match.id);
        if (onDefaults) onDefaults(applyEventTypeDefaults(match));
    }, [eventTypes, eventTypeId, selectedInstances, onEventTypeIdChange, onDefaults, playerCount]);
}

function useGameDetailsData(props: GameDetailsSectionProps) {
    const { game, eventTypeId, selectedInstances, onTitleChange, onDescriptionChange } = props;
    const registryGame = useRegistryLookup(game);
    const { data: eventTypesData } = useEventTypes(registryGame?.id);
    const eventTypes = eventTypesData?.data ?? [];
    // ROK-2359: core hands the slot the game slug; the plugin decides whether it is its game.
    const gameSlug = registryGame?.slug ?? null;
    const selectedEventType = eventTypes.find((t) => t.id === eventTypeId);
    const contentType = inferContentType(selectedEventType, selectedInstances);
    const computeSuggestion = useTitleSuggestion(selectedEventType, game, selectedInstances);
    const computeDescSuggestion = useDescriptionSuggestion(selectedInstances);
    useAutoFill({ computeSuggestion, computeDescSuggestion, title: props.title, description: props.description, titleIsAutoSuggested: props.titleIsAutoSuggested, descriptionIsAutoSuggested: props.descriptionIsAutoSuggested, onTitleChange, onDescriptionChange });
    return { eventTypes, gameSlug, contentType, computeSuggestion, computeDescSuggestion };
}

function handleEventTypeChange(
    raw: string, eventTypes: EventTypeDto[],
    onEventTypeIdChange: (id: number | null) => void, onSelectedInstancesChange: (i: Record<string, unknown>[]) => void,
    onEventTypeDefaults?: (defaults: Partial<SlotState>) => void,
) {
    if (raw === 'custom') {
        onEventTypeIdChange(null); onSelectedInstancesChange([]);
        if (onEventTypeDefaults) onEventTypeDefaults(applyEventTypeDefaults(null));
        return;
    }
    const id = parseInt(raw, 10);
    const et = eventTypes.find((t) => t.id === id);
    if (!et) return;
    onEventTypeIdChange(id); onSelectedInstancesChange([]);
    if (onEventTypeDefaults) onEventTypeDefaults(applyEventTypeDefaults(et));
}

export function GameDetailsSection(props: GameDetailsSectionProps) {
    const {
        game, eventTypeId, titleInputId = 'title', eventTypeSelectId = 'eventType', showEventType = true,
        onGameChange, onEventTypeIdChange, onSelectedInstancesChange, onEventTypeDefaults,
        interestCount, interestLoading, slotBetween,
    } = props;
    const d = useGameDetailsData(props);
    useAutoMatchEventType(eventTypeId, props.selectedInstances, d.eventTypes, onEventTypeIdChange, props.autoMatchAppliesDefaults ? (props.onAutoMatchDefaults ?? onEventTypeDefaults) : undefined, props.autoMatchPlayerCount ?? null);

    return (
        <>
            <GameSearchInput value={game} onChange={(g) => { onGameChange(g); onEventTypeIdChange(null); onSelectedInstancesChange([]); }} />
            <InterestStat game={game} interestCount={interestCount} interestLoading={interestLoading} />
            {showEventType && d.eventTypes.length > 0 && (
                <EventTypeDropdown eventTypeSelectId={eventTypeSelectId} eventTypeId={eventTypeId} eventTypes={d.eventTypes}
                    onEventTypeChange={(raw) => handleEventTypeChange(raw, d.eventTypes, onEventTypeIdChange, onSelectedInstancesChange, onEventTypeDefaults)} />
            )}
            {d.gameSlug && d.contentType && (
                <PluginSlot name="event-create:content-browser"
                    context={{ gameSlug: d.gameSlug, contentType: d.contentType, selectedInstances: props.selectedInstances, onInstancesChange: (instances: Record<string, unknown>[]) => onSelectedInstancesChange(instances) }} />
            )}
            {slotBetween}
            <TitleField titleInputId={titleInputId} title={props.title} titleError={props.titleError}
                titleIsAutoSuggested={props.titleIsAutoSuggested} placeholder={d.computeSuggestion() || 'Weekly Raid Night'} onTitleChange={props.onTitleChange} />
            <DescriptionField titleInputId={titleInputId} description={props.description}
                descriptionIsAutoSuggested={props.descriptionIsAutoSuggested} placeholder={d.computeDescSuggestion() || 'Add details about this event...'} onDescriptionChange={props.onDescriptionChange} />
        </>
    );
}
