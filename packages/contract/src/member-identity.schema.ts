import { z } from 'zod';

/**
 * ROK-2420 D3 — the member-facing Discord avatar fragment (S1: defined, not
 * yet used by any DTO). `discordAvatarUrl` is a signed, API-relative proxy
 * path (`/discord-avatars/...`), or null for anonymous projections and people
 * with no usable Discord avatar. `discordLinked` replaces every
 * `isDiscordLinked(discordId)` read, so member DTOs can drop the snowflake.
 */
export const MemberDiscordAvatarSchema = z.object({
  discordAvatarUrl: z.string().nullable(),
  discordLinked: z.boolean(),
});

export type MemberDiscordAvatar = z.infer<typeof MemberDiscordAvatarSchema>;
