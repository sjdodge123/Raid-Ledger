/** ROK-2420 S2 — a BG3 party claim's avatar uses the signed proxy URL. */
import { describe, it, expect } from 'vitest';
import { API_BASE_URL } from '../../../lib/config';
import { claimAvatarUser } from './bg3-claim-control.helpers';

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';
const SIGNED = { discordAvatarUrl: PROXY, discordLinked: true };

describe('claimAvatarUser (ROK-2420)', () => {
    it('resolves the signed proxy URL', () => {
        const user = claimAvatarUser({ userId: 7, displayName: 'K', avatarUrl: null, avatar: null, ...SIGNED });
        expect(user.avatar).toBe(`${API_BASE_URL}${PROXY}`);
    });
});
