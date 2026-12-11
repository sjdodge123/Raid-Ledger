import { discordAvatarFields, type DiscordAvatarFields } from '../../lib/avatar';
import type { ViewerEventRosterDto } from '../../lib/api/viewer-event-schemas';

/** Omits an absent character name instead of carrying the key as `undefined`. */
type AttendeeCharacter = { gameId: number | string; name?: string; avatarUrl: string | null };
export type RawAttendeeCharacter = { gameId: number | string; name?: string | undefined; avatarUrl: string | null };
function toAttendeeCharacter({ gameId, name, avatarUrl }: RawAttendeeCharacter): AttendeeCharacter {
    return { gameId, avatarUrl, ...(name === undefined ? {} : { name }) };
}

/** `{ characters }` when the user has a character list, `{}` otherwise, so no key carries `undefined`. */
export function withCharacters(chars: RawAttendeeCharacter[] | undefined): { characters?: AttendeeCharacter[] } {
    return chars ? { characters: chars.map(toAttendeeCharacter) } : {};
}

/** A roster user as the avatar shapes the event page draws (game-time widget, mobile quick info). */
export type AttendeeUser = {
    id: number; username: string; avatar?: string | null | undefined; discordId?: string | null | undefined;
    customAvatarUrl?: string | null | undefined; characters?: unknown[] | undefined;
} & DiscordAvatarFields;

/** One roster user as an attendee avatar; forwards the signed Discord avatar fields (ROK-2420). */
function toAttendeeAvatar(user: AttendeeUser) {
    return {
        id: user.id,
        username: user.username,
        avatar: user.avatar ?? null,
        discordId: user.discordId ?? null,
        customAvatarUrl: user.customAvatarUrl ?? null,
        ...discordAvatarFields(user),
        ...withCharacters(user.characters as RawAttendeeCharacter[] | undefined),
    };
}

export function mapGameTimeAttendees(roster: ViewerEventRosterDto | undefined) {
    return roster?.signups.slice(0, 6).map(s => toAttendeeAvatar(s.user));
}

/** The mobile quick-info bar's first five attendees in roster order, or null when nobody signed up. */
export function mapQuickInfoAvatars<S extends { user: AttendeeUser }>(
    signups: S[] | undefined,
    sortFn: (a: S, b: S) => number,
) {
    return signups && signups.length > 0 ? [...signups].sort(sortFn).slice(0, 5).map(s => toAttendeeAvatar(s.user)) : null;
}
