/**
 * ROK-2458 — "Follow this week's events": the exact copy (spec §5c) and the
 * pure helpers the dialog and card share — the settings draft, its diff
 * against the stored settings, the live preview and the save-error parsing.
 */
import type { GuildMotdEvents, PutGuildMotdEvents } from '@raid-ledger/contract';
import { errorBodyOf } from '../../../lib/api/api-error';

export const MOTD_EVENTS_COPY = {
    switchLabel: 'Follow this week\'s events',
    switchHint: 'The hub writes the Message of the Day from your guild\'s events with open spots in the next 7 days, and updates it as people sign up.',
    notSaved: 'Not saved yet',
    openerLabel: 'Opening line',
    openerHint: 'Comes first. Plain text, no | character.',
    timezoneLabel: 'Guild timezone',
    timezoneHint: 'Event times in the message use this timezone.',
    previewHint: 'Written from your events. Turn off "Follow this week\'s events" to edit it yourself.',
    behindHeading: 'In game is behind',
    behindBody: 'The hub message changed since the game last reported it. Copy it and paste it in game.',
    behindNeverReported: 'The game has not reported its Message of the Day yet. Copy it and paste it in game.',
    adoptBlockedHint: 'This message follows your events, so the game text can\'t replace it.',
    settingsError: 'Couldn\'t save the event settings. Try again.',
} as const;

/**
 * The preview is the server's text for the SAVED timezone. While another zone is
 * picked, the timezone hint says the times change on save (the server writes them).
 */
export function timezonePendingHint(shownAbbr: string, pickedAbbr: string | null): string {
    const to = pickedAbbr === null || pickedAbbr === '' ? '' : ` to ${pickedAbbr}`;
    return `The preview still shows ${shownAbbr} times. They change${to} when you save.`;
}

/** `Community default (EST)`; the bare label when the abbreviation is unknown. */
export function communityDefaultLabel(abbr: string | null): string {
    return abbr === null || abbr === '' ? 'Community default' : `Community default (${abbr})`;
}

/** `Updated 5 min ago from this week's events` — `ago` is the shared `syncedAgo` text. */
export function composedUpdatedLine(ago: string): string {
    return `Updated ${ago} from this week's events`;
}

/** The editable part of the settings — exactly the PUT block. */
export type MotdEventsDraft = PutGuildMotdEvents;

export function motdEventsDraftOf(stored: GuildMotdEvents | undefined): MotdEventsDraft | null {
    if (stored === undefined) return null;
    return { enabled: stored.enabled, opener: stored.opener, timezone: stored.timezone };
}

/** True when the switch, opener or timezone differ from the stored settings (the PUT then carries the block). */
export function motdEventsChanged(draft: MotdEventsDraft | null, stored: GuildMotdEvents | undefined): boolean {
    if (draft === null || stored === undefined) return false;
    return draft.enabled !== stored.enabled || draft.opener !== stored.opener || draft.timezone !== stored.timezone;
}

/**
 * The live preview: the server's preview of the saved settings with the
 * opener edit applied by prefix replacement. The saved text always comes
 * from the server; this is only what the officer sees while typing.
 */
export function livePreview(stored: GuildMotdEvents, opener: string): string {
    if (opener === stored.opener || !stored.preview.startsWith(stored.opener)) return stored.preview;
    return `${opener}${stored.preview.slice(stored.opener.length)}`;
}

/** The 400 field messages for one key (`motdEvents` / `motd`), or null. */
export function fieldErrorOf(error: unknown, key: 'motdEvents' | 'motd'): string | null {
    const list = errorBodyOf(error)?.[key];
    if (!Array.isArray(list)) return null;
    const messages = list.filter((m): m is string => typeof m === 'string');
    return messages.length > 0 ? messages.join(' ') : null;
}
