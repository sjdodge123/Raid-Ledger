/** ROK-2420 S2 — a match member's avatar uses the signed proxy URL. */
import { describe, it, expect } from 'vitest';
import { API_BASE_URL } from '../../lib/config';
import { toUser } from './MatchContextCard.helpers';

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';
const SIGNED = { discordAvatarUrl: PROXY, discordLinked: true };

describe('MatchContextCard toUser (ROK-2420)', () => {
    it('resolves the signed proxy URL', () => {
        const user = toUser({
            id: 1, matchId: 1, userId: 7, source: 'voted', createdAt: '2026-12-01T00:00:00Z', displayName: 'K',
            // discordId stays required on match members until S3b (ROK-2420, Lead option b).
            avatar: null, discordId: null, customAvatarUrl: null, schedulingSubmittedAt: null,
            joinedAt: '2026-12-01T00:00:00Z', ...SIGNED,
        });
        expect(user.avatar).toBe(`${API_BASE_URL}${PROXY}`);
    });
});
