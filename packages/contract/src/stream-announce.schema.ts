import { z } from 'zod';

// ============================================================
// Go-live announcement opt-in (ROK-2412)
// ============================================================
// Owned by the `twitch` plugin. Body of
// `PUT /plugins/twitch/stream-links/me/twitch/announce`; the answer is the
// Twitch link as `StreamLinkDto`. Turning it on needs a verified link.

/** Error codes the opt-in route puts in its JSON body. */
export const TWITCH_LINK_NOT_FOUND = 'TWITCH_LINK_NOT_FOUND' as const;
export const TWITCH_LINK_NOT_VERIFIED = 'TWITCH_LINK_NOT_VERIFIED' as const;

export const UpdateTwitchAnnounceOptInSchema = z
  .object({ announceOptIn: z.boolean() })
  .strict();
export type UpdateTwitchAnnounceOptInDto = z.infer<
  typeof UpdateTwitchAnnounceOptInSchema
>;
