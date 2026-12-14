/**
 * ROK-2458 — editors only, while the MOTD follows this week's events and the
 * hub text is newer than what the game last reported: a §4.7 `warning`
 * status banner "In game is behind" inside the MOTD block (the slot of the
 * "Changed in game" notice). No button: the block's own "Copy for in-game"
 * sits directly above it (Lead 2026-12-14).
 */
import type { JSX } from 'react';
import type { GuildIngameGameReport, GuildMotdEvents } from '@raid-ledger/contract';
import { DialogBanner } from '../../../components/ui/dialog-banner';
import { MOTD_EVENTS_COPY as COPY } from './guild-text-motd-events.copy';

interface Props {
    events: GuildMotdEvents | undefined;
    /** What the game last reported for the MOTD; null/undefined = it never has. */
    report: GuildIngameGameReport | null | undefined;
}

export function MotdBehindBanner({ events, report }: Props): JSX.Element | null {
    if (events?.enabled !== true || !events.inGameBehind || report?.changedInGame === true) return null;
    const neverReported = report === null || report === undefined;
    return (
        <DialogBanner tone="warning" role="status" spacing="" testId="guild-text-motd-behind">
            <div className="flex min-w-0 basis-full flex-col gap-1">
                <p className="text-xs font-medium">{COPY.behindHeading}</p>
                <p>{neverReported ? COPY.behindNeverReported : COPY.behindBody}</p>
            </div>
        </DialogBanner>
    );
}
