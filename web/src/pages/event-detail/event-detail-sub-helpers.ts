import { discordAvatarFields } from '../../lib/avatar';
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

export function mapGameTimeAttendees(roster: ViewerEventRosterDto | undefined) {
    return roster?.signups.slice(0, 6).map(s => ({
        id: s.user.id,
        username: s.user.username,
        avatar: s.user.avatar ?? null,
        discordId: s.user.discordId ?? null,
        customAvatarUrl: s.user.customAvatarUrl ?? null,
        ...discordAvatarFields(s.user),
        ...withCharacters(s.user.characters as RawAttendeeCharacter[] | undefined),
    }));
}
