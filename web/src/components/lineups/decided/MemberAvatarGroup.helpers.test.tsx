/** ROK-2420 S2 — the avatar-group adapter forwards the signed Discord avatar fields. */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { API_BASE_URL } from '../../../lib/config';
import { MemberAvatarGroup } from './MemberAvatarGroup';
import { toAvatarGroupMember } from './MemberAvatarGroup.helpers';

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';
const SIGNED = { discordAvatarUrl: PROXY, discordLinked: true };

describe('MemberAvatarGroup signed avatar (ROK-2420)', () => {
    it('toAvatarGroupMember (scheduling voters, match members, pending voters) forwards the fields', () => {
        const m = toAvatarGroupMember({ userId: 7, displayName: 'K', avatar: null, customAvatarUrl: null, ...SIGNED });
        expect(m).toMatchObject(SIGNED);
    });

    it('renders the prefixed proxy URL for a member with no discordId', () => {
        render(<MemberAvatarGroup members={[{ userId: 7, displayName: 'Karlach', avatar: null, customAvatarUrl: null, ...SIGNED }]} />);
        expect(screen.getByRole('img', { name: 'Karlach' })).toHaveAttribute('src', `${API_BASE_URL}${PROXY}`);
    });
});
