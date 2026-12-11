import type { Bg3PartyClaim } from '@raid-ledger/contract';
import { toAvatarUser, discordAvatarFields } from '../../../lib/avatar';

/** ROK-2069: custom → Discord CDN → initials, like every other avatar. `avatarUrl` is the legacy custom path. */
export function claimAvatarUser(claim: Bg3PartyClaim) {
    return toAvatarUser({
        id: claim.userId,
        avatar: claim.avatar ?? null,
        discordId: claim.discordId,
        customAvatarUrl: claim.customAvatarUrl ?? claim.avatarUrl,
        ...discordAvatarFields(claim),
    });
}
