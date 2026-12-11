import { discordAvatarFields, type DiscordAvatarFields } from '../../../lib/avatar';

export interface Member extends DiscordAvatarFields {
  userId: number;
  displayName: string;
  avatar: string | null;
  discordId?: string | null | undefined;
  customAvatarUrl: string | null;
  characters?: Array<{ gameId: number | string; name?: string; avatarUrl: string | null }>;
}

/**
 * ROK-2420 S2 — the avatar-group shape of any member/voter DTO. Forwards the
 * signed-avatar fields so a rebuilt object never drops them.
 */
export function toAvatarGroupMember(m: {
  userId: number;
  displayName: string;
  avatar: string | null;
  discordId?: string | null | undefined;
  customAvatarUrl: string | null;
} & DiscordAvatarFields): Member {
  return {
    userId: m.userId,
    displayName: m.displayName,
    avatar: m.avatar,
    discordId: m.discordId,
    customAvatarUrl: m.customAvatarUrl,
    ...discordAvatarFields(m),
  };
}
