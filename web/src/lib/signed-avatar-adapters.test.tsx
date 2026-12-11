/** ROK-2420 S2 (c) — adapters that rebuild avatar objects forward the signed-avatar fields. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AvatarWithFallback } from '../components/shared/AvatarWithFallback';
import { MemberAvatarGroup } from '../components/lineups/decided/MemberAvatarGroup';
import { toAvatarGroupMember } from '../components/lineups/decided/MemberAvatarGroup.helpers';
import { forumByline } from '../components/hub/forum/forum-byline';
import { claimAvatarUser } from '../plugins/bg3/hub/bg3-claim-control.helpers';
import { toUser as matchMemberToUser } from '../pages/scheduling/MatchContextCard.helpers';

vi.mock('./config', () => ({ API_BASE_URL: '/api' }));

const PROXY = '/discord-avatars/u/7/3?size=64&sig=abc';
const SIGNED = { discordAvatarUrl: PROXY, discordLinked: true };

describe('avatar adapters forward discordAvatarUrl + discordLinked', () => {
    it('toAvatarGroupMember (scheduling voters, match members, pending voters)', () => {
        const m = toAvatarGroupMember({ userId: 7, displayName: 'K', avatar: null, customAvatarUrl: null, ...SIGNED });
        expect(m).toMatchObject(SIGNED);
    });

    it('MemberAvatarGroup renders the prefixed proxy URL for a member with no discordId', () => {
        render(<MemberAvatarGroup members={[{ userId: 7, displayName: 'Karlach', avatar: null, customAvatarUrl: null, ...SIGNED }]} />);
        expect(screen.getByRole('img', { name: 'Karlach' })).toHaveAttribute('src', `/api${PROXY}`);
    });

    it('MatchContextCard toUser', () => {
        const user = matchMemberToUser({
            id: 1, matchId: 1, userId: 7, source: 'voted', createdAt: '2026-12-01T00:00:00Z', displayName: 'K',
            // discordId stays required on match members until S3b (ROK-2420, Lead option b).
            avatar: null, discordId: null, customAvatarUrl: null, schedulingSubmittedAt: null,
            joinedAt: '2026-12-01T00:00:00Z', ...SIGNED,
        });
        expect(user.avatar).toBe(`/api${PROXY}`);
    });

    it('bg3 claimAvatarUser', () => {
        const user = claimAvatarUser({ userId: 7, displayName: 'K', avatarUrl: null, avatar: null, ...SIGNED });
        expect(user.avatar).toBe(`/api${PROXY}`);
    });
});

describe('API-relative normalisation at the readers', () => {
    it('AvatarWithFallback prefixes a proxy avatarUrl', () => {
        render(<AvatarWithFallback avatarUrl={PROXY} username="Karlach" />);
        expect(screen.getByRole('img', { name: 'Karlach' })).toHaveAttribute('src', `/api${PROXY}`);
    });

    it('forumByline prefixes a member author proxy URL', () => {
        const author = { userId: 7, displayName: 'Karlach', avatarUrl: PROXY };
        expect(forumByline({ author }).avatarUrl).toBe(`/api${PROXY}`);
    });
});
