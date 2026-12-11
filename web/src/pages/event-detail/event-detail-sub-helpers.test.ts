/** ROK-2420 S2 — the event page's attendee avatars forward the signed Discord avatar fields. */
import { describe, it, expect } from 'vitest';
import type { ViewerEventRosterDto } from '../../lib/api/viewer-event-schemas';
import { mapGameTimeAttendees, mapQuickInfoAvatars } from './event-detail-sub-helpers';

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';
const SIGNED = { discordAvatarUrl: PROXY, discordLinked: true };
const user = { id: 7, username: 'Karlach', avatar: null, customAvatarUrl: null, ...SIGNED };

describe('event-detail attendee avatars forward discordAvatarUrl + discordLinked (ROK-2420)', () => {
    it('mapGameTimeAttendees (game-time widget bridge)', () => {
        const roster = { signups: [{ id: 1, user }] } as unknown as ViewerEventRosterDto;
        expect(mapGameTimeAttendees(roster)?.[0]).toMatchObject({ id: 7, discordId: null, ...SIGNED });
    });

    it('mapQuickInfoAvatars (mobile quick info)', () => {
        const avatars = mapQuickInfoAvatars([{ id: 1, user }], () => 0);
        expect(avatars?.[0]).toMatchObject({ id: 7, discordId: null, ...SIGNED });
    });

    it('mapQuickInfoAvatars is null with no signups', () => {
        expect(mapQuickInfoAvatars([], () => 0)).toBeNull();
        expect(mapQuickInfoAvatars(undefined, () => 0)).toBeNull();
    });
});
