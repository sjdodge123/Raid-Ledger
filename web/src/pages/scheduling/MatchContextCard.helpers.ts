import type { MatchDetailResponseDto } from '@raid-ledger/contract';
import { toAvatarUser, discordAvatarFields } from '../../lib/avatar';

/** Convert a match member to an AvatarUser for the shared component. */
export function toUser(m: MatchDetailResponseDto['members'][number]) {
  return toAvatarUser({
    id: m.userId,
    avatar: m.avatar,
    discordId: m.discordId,
    customAvatarUrl: m.customAvatarUrl,
    ...discordAvatarFields(m),
  });
}
