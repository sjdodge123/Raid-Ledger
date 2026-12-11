import { useMemo, useState } from 'react';
import { discordAvatarFields, type DiscordAvatarFields } from '../../../lib/avatar';
import { Link } from 'react-router-dom';
import { useGameTimeEditor } from '../../../hooks/use-game-time-editor';
import { useMediaQuery } from '../../../hooks/use-media-query';
import { Modal } from '../../ui/modal';
import { GameTimeGrid } from './GameTimeGrid';
import type { GameTimePreviewBlock } from './GameTimeGrid';
import { MemberAvatarGroup } from '../../lineups/decided/MemberAvatarGroup';
import { checkGameTimeOverlap, walkEventHours } from './game-time-overlap.utils';
import { PHONE_MQ } from '../../../lib/breakpoints';
import { cssUrl } from '../../../constants/game-colors';

/** ROK-2420: carries the signed-avatar fields so the group can prefer them. */
interface AttendeePreview extends DiscordAvatarFields {
    id: number;
    username: string;
    avatar: string | null;
    customAvatarUrl?: string | null;
    discordId?: string | null;
    characters?: Array<{ gameId: number | string; name?: string; avatarUrl: string | null }>;
}

interface GameTimeWidgetProps {
    eventStartTime: string;
    eventEndTime: string;
    eventTitle?: string | undefined;
    gameName?: string | undefined;
    gameSlug?: string | undefined;
    gameId?: number | null | undefined;
    coverUrl?: string | null | undefined;
    description?: string | null | undefined;
    creatorUsername?: string | null | undefined;
    attendees?: AttendeePreview[] | undefined;
    attendeeCount?: number | undefined;
}

interface PreviewBlockMeta {
    label: string;
    variant: 'selected';
    title?: string;
    gameName?: string;
    gameSlug?: string;
    coverUrl?: string | null;
    description?: string | null;
    creatorUsername?: string | null;
    attendees?: AttendeePreview[];
    attendeeCount?: number;
    gameId?: number | null;
}

type PreviewMetaInput = Pick<GameTimeWidgetProps, 'eventTitle' | 'gameName' | 'gameSlug' | 'coverUrl' | 'description' | 'creatorUsername' | 'attendees' | 'attendeeCount' | 'gameId'>;

/** The preview blocks' event metadata; a prop left undefined is omitted rather than carried as an `undefined` key. */
function toPreviewMeta(p: PreviewMetaInput): PreviewBlockMeta {
    return {
        label: p.eventTitle ?? 'This Event',
        variant: 'selected',
        ...(p.eventTitle === undefined ? {} : { title: p.eventTitle }),
        ...(p.gameName === undefined ? {} : { gameName: p.gameName }),
        ...(p.gameSlug === undefined ? {} : { gameSlug: p.gameSlug }),
        ...(p.coverUrl === undefined ? {} : { coverUrl: p.coverUrl }),
        ...(p.description === undefined ? {} : { description: p.description }),
        ...(p.creatorUsername === undefined ? {} : { creatorUsername: p.creatorUsername }),
        ...(p.attendees === undefined ? {} : { attendees: p.attendees }),
        ...(p.attendeeCount === undefined ? {} : { attendeeCount: p.attendeeCount }),
        ...(p.gameId === undefined ? {} : { gameId: p.gameId }),
    };
}

function collectDayHours(startTime: string, endTime: string): Map<number, number[]> {
    const dayHours = new Map<number, number[]>();
    walkEventHours(startTime, endTime, (dayOfWeek, hour) => {
        const hours = dayHours.get(dayOfWeek) ?? [];
        hours.push(hour);
        dayHours.set(dayOfWeek, hours);
    });
    return dayHours;
}

function buildPreviewBlocks(
    dayHours: Map<number, number[]>,
    meta: Omit<GameTimePreviewBlock, 'dayOfWeek' | 'startHour' | 'endHour'>,
): GameTimePreviewBlock[] {
    const blocks: GameTimePreviewBlock[] = [];
    for (const [dayOfWeek, hours] of dayHours) {
        hours.sort((a, b) => a - b);
        let blockStart = hours[0];
        if (blockStart === undefined) continue;
        let prev = blockStart;
        for (const hour of hours.slice(1)) {
            if (hour !== prev + 1) {
                blocks.push({ dayOfWeek, startHour: blockStart, endHour: prev + 1, ...meta });
                blockStart = hour;
            }
            prev = hour;
        }
        blocks.push({ dayOfWeek, startHour: blockStart, endHour: prev + 1, ...meta });
    }
    return blocks;
}

function formatTimeLabel(startTime: string, endTime: string): string {
    const fmt = (d: Date) => {
        const h = d.getHours();
        const m = d.getMinutes();
        const h12 = h % 12 || 12;
        const ampm = h < 12 ? 'AM' : 'PM';
        return m > 0 ? `${h12}:${m.toString().padStart(2, '0')} ${ampm}` : `${h12} ${ampm}`;
    };
    return `${fmt(new Date(startTime))} – ${fmt(new Date(endTime))}`;
}

function OverlapBadge({ hasOverlap }: { hasOverlap: boolean }) {
    if (hasOverlap) {
        return (
            <>
                <svg className="w-4 h-4 text-success shrink-0" style={{ filter: 'drop-shadow(0 0 4px rgba(52, 211, 153, 0.6))' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                <span className="text-xs font-semibold uppercase tracking-wide text-success">Inside Game Time</span>
            </>
        );
    }
    return (
        <>
            <svg className="w-4 h-4 text-warning shrink-0" style={{ filter: 'drop-shadow(0 0 4px rgba(251, 191, 36, 0.5))' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Outside Game Time</span>
        </>
    );
}

function EventDetailHeader({ title, coverUrl, gameName, timeLabel, creatorUsername }: {
    title: string; coverUrl?: string | null | undefined; gameName?: string | undefined; timeLabel: string; creatorUsername?: string | null | undefined;
}) {
    return (
        <>
            {coverUrl && <div className="w-14 h-14 rounded-lg bg-cover bg-center shrink-0 ring-1 ring-white/10" style={{ backgroundImage: cssUrl(coverUrl) }} />}
            <div className="flex-1 min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-success">Highlighted Event</p>
                <h4 className="text-sm font-semibold text-foreground truncate mt-1">{title}</h4>
                <div className="flex items-center gap-2 mt-1 text-xs text-muted">
                    {gameName && <span>{gameName}</span>}
                    {gameName && timeLabel && <span className="text-faint" aria-hidden="true">·</span>}
                    {timeLabel && <span>{timeLabel}</span>}
                </div>
                {creatorUsername && <p className="text-[11px] text-dim mt-1">Hosted by {creatorUsername}</p>}
            </div>
        </>
    );
}

function EventDetailCard({ title, coverUrl, gameName, gameId, timeLabel, creatorUsername, attendees }: {
    title: string; coverUrl?: string | null | undefined; gameName?: string | undefined; timeLabel: string; creatorUsername?: string | null | undefined;
    gameId?: number | null | undefined; attendees?: AttendeePreview[] | undefined;
}) {
    return (
        <div className="rounded-lg border border-edge bg-panel/50 overflow-hidden">
            <div className="flex items-start gap-3 p-3">
                <EventDetailHeader title={title} coverUrl={coverUrl} gameName={gameName} timeLabel={timeLabel} creatorUsername={creatorUsername} />
                {attendees && attendees.length > 0 && (
                    <div className="shrink-0 self-center">
                        <MemberAvatarGroup
                            members={attendees.map((attendee) => ({
                                userId: attendee.id,
                                displayName: attendee.username,
                                avatar: attendee.avatar,
                                discordId: attendee.discordId ?? null,
                                customAvatarUrl: attendee.customAvatarUrl ?? null,
                                ...discordAvatarFields(attendee),
                                ...(attendee.characters ? { characters: attendee.characters } : {}),
                            }))}
                            max={4}
                            gameId={gameId ?? undefined}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}

function useGameTimeWidgetData(props: GameTimeWidgetProps) {
    const { eventStartTime, eventEndTime, eventTitle, gameName, gameSlug, gameId, coverUrl, description, creatorUsername, attendees, attendeeCount } = props;
    const editor = useGameTimeEditor({ enabled: true });
    const hasOverlap = useMemo(() => checkGameTimeOverlap(editor.slots, eventStartTime, eventEndTime), [editor.slots, eventStartTime, eventEndTime]);
    const previewBlocks = useMemo<GameTimePreviewBlock[]>(() => {
        const dayHours = collectDayHours(eventStartTime, eventEndTime);
        const meta = toPreviewMeta({ eventTitle, gameName, gameSlug, coverUrl, description, creatorUsername, attendees, attendeeCount, gameId });
        return buildPreviewBlocks(dayHours, meta);
    }, [eventStartTime, eventEndTime, eventTitle, gameName, gameSlug, gameId, coverUrl, description, creatorUsername, attendees, attendeeCount]);
    const eventTimeLabel = useMemo(() => formatTimeLabel(eventStartTime, eventEndTime), [eventStartTime, eventEndTime]);
    return { editor, hasOverlap, previewBlocks, eventTimeLabel };
}

function GameTimeWidgetModalHeader({ onClose }: { onClose: () => void }) {
    return (
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
                <p className="text-muted text-xs">Your weekly availability, with this event highlighted.</p>
                <p className="text-dim text-xs mt-1">Tap a day to add a block, or drag a block&apos;s handles — then Save.</p>
            </div>
            {/* A plain link, not a button: the grid below this is editable now, so
                a prominent full-width control pointing away from it competed with
                the thing it sits on top of. It stays because absences and presets
                live on the profile panel and have no equivalent here. */}
            <Link
                to="/profile/gaming"
                onClick={onClose}
                className="inline-flex shrink-0 items-center self-start py-2 text-xs font-medium text-muted underline-offset-2 hover:text-foreground hover:underline transition-colors md:min-h-0 min-h-[44px]"
            >
                Absences and presets &rarr;
            </Link>
        </div>
    );
}

function GameTimeWidgetModal({ editor, previewBlocks, eventTitle, coverUrl, gameName, gameId, eventTimeLabel, creatorUsername, attendees, onClose }: {
    editor: ReturnType<typeof useGameTimeEditor>; previewBlocks: GameTimePreviewBlock[];
    eventTitle?: string | undefined; coverUrl?: string | null | undefined; gameName?: string | undefined; gameId?: number | null | undefined; eventTimeLabel: string; creatorUsername?: string | null | undefined;
    attendees?: AttendeePreview[] | undefined;
    onClose: () => void;
}) {
    const isMobile = useMediaQuery(PHONE_MQ);

    return (
        <Modal isOpen onClose={onClose} title="My Game Time" maxWidth="max-w-3xl" bodyClassName="p-4 pb-6 overflow-y-auto max-h-[calc(90vh-8rem)]">
            <div className="space-y-4">
                <GameTimeWidgetModalHeader onClose={onClose} />
                <div className="rounded-lg border border-edge overflow-hidden">
                    <GameTimeGrid
                        slots={editor.slots}
                        onChange={editor.handleChange}
                        tzLabel={editor.tzLabel}
                        previewBlocks={previewBlocks}
                        calendarBusy={editor.calendarBusy}
                        hourRange={[9, 2]}
                        compact
                        noStickyOffset
                        fullDayNames={!isMobile}
                    />
                </div>
                {eventTitle && <EventDetailCard title={eventTitle} coverUrl={coverUrl} gameName={gameName} gameId={gameId} timeLabel={eventTimeLabel} creatorUsername={creatorUsername} attendees={attendees} />}
                <WidgetSaveRow editor={editor} onClose={onClose} />
            </div>
        </Modal>
    );
}

/**
 * Explicit save (operator call 2026-08-27). People open this modal to check an
 * event against their availability, so an edit made while looking must not
 * persist on its own — unlike the onboarding step, which auto-saves on unmount.
 *
 * Pinned to the bottom of the modal body, which scrolls: in flow the button sat
 * below the grid and the event card, off screen on both viewports. Opaque and
 * above z-[21], or the event preview-block overlays paint over the Save button.
 */
function WidgetSaveRow({ editor, onClose }: {
    editor: ReturnType<typeof useGameTimeEditor>; onClose: () => void;
}) {
    return (
        <div className="sticky bottom-0 z-30 -mx-4 -mb-6 flex items-center justify-end gap-2 border-t border-edge bg-surface px-4 py-3">
            {editor.isDirty && <span className="mr-auto text-xs text-muted" data-testid="widget-unsaved">Unsaved changes</span>}
            <button
                type="button" onClick={onClose}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-edge text-muted hover:text-foreground transition-colors"
                data-testid="widget-cancel-game-time"
            >
                Cancel
            </button>
            <button
                type="button" onClick={() => void editor.save()}
                disabled={!editor.isDirty || editor.isSaving}
                className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-default transition-colors"
                data-testid="widget-save-game-time"
            >
                {editor.isSaving ? 'Saving...' : 'Save'}
            </button>
        </div>
    );
}

export function GameTimeWidget(props: GameTimeWidgetProps) {
    const { eventTitle, gameName, gameId, coverUrl, creatorUsername, attendees } = props;
    const { editor, hasOverlap, previewBlocks, eventTimeLabel } = useGameTimeWidgetData(props);
    const [showModal, setShowModal] = useState(false);
    if (editor.isLoading) return null;

    return (
        <>
            <div className="flex items-center gap-2 h-full min-h-[2.75rem] px-3 rounded-lg cursor-pointer transition-colors"
                style={{ background: 'var(--gt-widget-bg)', backdropFilter: 'blur(8px)', border: hasOverlap ? '1px solid rgba(52, 211, 153, 0.3)' : '1px solid var(--gt-widget-border)' }}
                onClick={() => setShowModal(true)} data-testid="game-time-widget">
                <OverlapBadge hasOverlap={hasOverlap} />
                <svg className="w-3 h-3 text-dim ml-auto shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                </svg>
            </div>
            {showModal && <GameTimeWidgetModal editor={editor} previewBlocks={previewBlocks}
                eventTitle={eventTitle} coverUrl={coverUrl} gameName={gameName} gameId={gameId} eventTimeLabel={eventTimeLabel}
                creatorUsername={creatorUsername} attendees={attendees}
                onClose={() => { editor.discard(); setShowModal(false); }} />}
        </>
    );
}
