import { memo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { EventHubRef } from '@raid-ledger/contract';
import { UserLink } from '../common/UserLink';
import { toAvatarUser } from '../../lib/avatar';
import { formatDuration } from '../../utils/game-utils';
import { useTimezoneStore } from '../../stores/timezone-store';
import { useScrollDirection } from '../../hooks/use-scroll-direction';
import { SeriesBadge } from './SeriesBadge';
import { StatusChip } from '../ui/status-chip';
import { HUB_PAGE_PREFIX } from '../routing/hub-paths';
import { hubCopy } from '../hub/hub-copy';
import { safeHttpUrl } from '../../lib/safe-http-url';
import { cssUrl } from '../../constants/game-colors';
import './EventBanner.css';

interface EventBannerProps {
    title: string;
    game: {
        id?: number;
        name: string;
        coverUrl?: string | null;
    } | null;
    startTime: string;
    endTime: string;
    creator: {
        id: number;
        username: string;
        avatar?: string | null;
        discordId?: string | null | undefined;
        customAvatarUrl?: string | null | undefined;
    };
    description?: string | null;
    voiceChannelName?: string | null;
    voiceChannelUrl?: string | null;
    /** Set while the temporary voice channel is planned: the ISO time it opens. Renders "name · opens <time>", never a link. */
    voiceChannelOpensAt?: string | null;
    isCollapsed?: boolean;
    recurrenceGroupId?: string | null | undefined;
    /** ROK-1893: the visible hub the event belongs to (`null` when untagged or the hub is hidden, R28). */
    hub?: EventHubRef | null | undefined;
    /** ROK-2465: a reschedule poll is open — strike the old time and mark it "Rescheduling". */
    isRescheduling?: boolean;
}

function useFormattedTimes(startTime: string, endTime: string) {
    const resolved = useTimezoneStore((s) => s.resolved);
    const startDate = new Date(startTime);
    const endDate = new Date(endTime);

    const dateStr = new Intl.DateTimeFormat('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: resolved,
    }).format(startDate);

    const timeStr = new Intl.DateTimeFormat('en-US', {
        hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: resolved,
    }).format(startDate);

    const duration = formatDuration(startDate, endDate);
    return { dateStr, timeStr, duration };
}

function CreatorLink({ creator }: { creator: EventBannerProps['creator'] }) {
    return (
        <UserLink userId={creator.id} username={creator.username}
            user={toAvatarUser({ ...creator, avatar: creator.avatar ?? null })} showAvatar size="sm" />
    );
}

/** The event time as rendered, struck through while a new one is being voted on (ROK-2465). */
function EventTime({ isOff, children }: { isOff: boolean; children: ReactNode }) {
    return isOff ? <s>{children}</s> : <>{children}</>;
}

function ReschedulingChip() {
    return <StatusChip tone="warning" title="Status: rescheduling" className="shrink-0">Rescheduling</StatusChip>;
}

function CollapsedBanner({ title, game, dateStr, timeStr, duration, creator, isHeaderHidden, isRescheduling }: {
    title: string; game: EventBannerProps['game']; dateStr: string; timeStr: string; duration: string;
    creator: EventBannerProps['creator']; isHeaderHidden: boolean; isRescheduling: boolean;
}) {
    return (
        <div className={`event-banner event-banner--collapsed${isHeaderHidden ? ' event-banner--collapsed--header-hidden' : ''}`} role="banner">
            {game && <span className="event-banner--collapsed__game" aria-label={game.name}>🎮</span>}
            <span className="event-banner--collapsed__title">{title}</span>
            <span className="event-banner--collapsed__date">📅 <EventTime isOff={isRescheduling}>{dateStr}</EventTime></span>
            <span className="event-banner--collapsed__time">⏱️ <EventTime isOff={isRescheduling}>{timeStr}</EventTime> ({duration})</span>
            {isRescheduling && <ReschedulingChip />}
            <span className="event-banner--collapsed__creator"><CreatorLink creator={creator} /></span>
        </div>
    );
}

function GameBadge({ game }: { game: NonNullable<EventBannerProps['game']> }) {
    if (game.id && game.id > 0) {
        return (
            <Link to={`/games/${game.id}`} className="event-banner__game event-banner__game--link">
                <span role="img" aria-hidden="true">🎮</span> {game.name}
            </Link>
        );
    }
    return (
        <span className="event-banner__game">
            <span role="img" aria-hidden="true">🎮</span> {game.name}
        </span>
    );
}

/** ROK-1893 §10.4: the hub link beside `GameBadge` — same pill + link class; "<name> <kind noun>" (ROK-1891: "Fable guild", "Ashlands server", "BG3 Friends hub"). */
function HubBadge({ hub }: { hub: EventHubRef }) {
    return (
        <Link to={`${HUB_PAGE_PREFIX}${hub.id}`} className="event-banner__game event-banner__game--link" data-testid="event-banner-hub">
            <span role="img" aria-hidden="true">⌂</span> {hub.name} {hubCopy(hub.kind).noun}
        </Link>
    );
}

function BannerBadges({ game, hub }: { game: EventBannerProps['game']; hub: EventHubRef | null | undefined }) {
    if (!hub) return game ? <GameBadge game={game} /> : null;
    return (
        <div className="flex flex-wrap gap-2">
            {game && <GameBadge game={game} />}
            <HubBadge hub={hub} />
        </div>
    );
}

/** Clock time (e.g. "8:30 PM") in the user's timezone — the banner's `timeStr` options without the zone name. */
function useClockTime(iso: string | null | undefined): string | null {
    const resolved = useTimezoneStore((s) => s.resolved);
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: resolved }).format(date);
}

function VoiceChannel({ name, url: rawUrl, opensAt }: { name: string; url?: string | null | undefined; opensAt?: string | null | undefined }) {
    const opensStr = useClockTime(opensAt);
    const url = opensStr ? undefined : safeHttpUrl(rawUrl);
    return (
        <>
            <span className="event-banner__separator">•</span>
            <span className="event-banner__voice-channel" data-testid="event-banner-voice-channel">
                <span role="img" aria-hidden="true">🔊</span>{' '}
                {url ? <a href={url} target="_blank" rel="noopener noreferrer">{name}</a> : name}
                {opensStr && ` · opens ${opensStr}`}
            </span>
        </>
    );
}

function BannerDate({ dateStr, timeStr, isRescheduling }: { dateStr: string; timeStr: string; isRescheduling: boolean }) {
    return (
        <>
            <span className="event-banner__date"><span role="img" aria-hidden="true">📅</span> <EventTime isOff={isRescheduling}>{dateStr} @ {timeStr}</EventTime></span>
            {isRescheduling && <ReschedulingChip />}
        </>
    );
}

function FullBanner({ title, game, hub, dateStr, timeStr, duration, creator, description, voiceChannelName, voiceChannelUrl, voiceChannelOpensAt, recurrenceGroupId, isRescheduling }: {
    title: string; game: EventBannerProps['game']; hub: EventHubRef | null | undefined; dateStr: string; timeStr: string; duration: string;
    creator: EventBannerProps['creator']; description?: string | null | undefined;
    voiceChannelName?: string | null | undefined; voiceChannelUrl?: string | null | undefined; voiceChannelOpensAt?: string | null | undefined; recurrenceGroupId?: string | null | undefined; isRescheduling: boolean;
}) {
    return (
        <div className="event-banner">
            {game?.coverUrl && <div className="event-banner__bg" style={{ backgroundImage: cssUrl(game.coverUrl) }} />}
            <div className="event-banner__content">
                <BannerBadges game={game} hub={hub} />
                <h1 className="event-banner__title">{title}</h1>
                <div className="event-banner__meta">
                    <BannerDate dateStr={dateStr} timeStr={timeStr} isRescheduling={isRescheduling} />
                    <span className="event-banner__separator">•</span>
                    <span className="event-banner__duration"><span role="img" aria-hidden="true">⏱️</span> {duration}</span>
                    {voiceChannelName && <VoiceChannel name={voiceChannelName} url={voiceChannelUrl} opensAt={voiceChannelOpensAt} />}
                    <span className="event-banner__separator">•</span>
                    <span className="event-banner__creator"><CreatorLink creator={creator} /></span>
                    {recurrenceGroupId && (
                        <>
                            <span className="event-banner__separator">•</span>
                            <SeriesBadge showLabel />
                        </>
                    )}
                </div>
                {description && <p className="event-banner__description">{description}</p>}
            </div>
        </div>
    );
}

/**
 * Full-width horizontal banner for event details (ROK-184 AC-1).
 * Supports two modes:
 *   - Full banner: cinematic header with game art, title, meta, and optional description
 *   - Collapsed banner: slim sticky bar with condensed info (ROK-192)
 */
export const EventBanner = memo(function EventBanner({
    title, game, startTime, endTime, creator, description,
    voiceChannelName, voiceChannelUrl, voiceChannelOpensAt, isCollapsed = false, recurrenceGroupId, hub, isRescheduling = false,
}: EventBannerProps) {
    const { dateStr, timeStr, duration } = useFormattedTimes(startTime, endTime);
    const scrollDirection = useScrollDirection();
    const isHeaderHidden = scrollDirection === 'down';

    if (isCollapsed) {
        return <CollapsedBanner title={title} game={game} dateStr={dateStr} timeStr={timeStr}
            duration={duration} creator={creator} isHeaderHidden={isHeaderHidden} isRescheduling={isRescheduling} />;
    }

    return <FullBanner title={title} game={game} hub={hub} dateStr={dateStr} timeStr={timeStr}
        duration={duration} creator={creator} description={description}
        voiceChannelName={voiceChannelName} voiceChannelUrl={voiceChannelUrl} voiceChannelOpensAt={voiceChannelOpensAt} recurrenceGroupId={recurrenceGroupId}
        isRescheduling={isRescheduling} />;
});
