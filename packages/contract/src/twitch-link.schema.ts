import { z } from 'zod';

/**
 * ROK-2411 — a player proves they own their Twitch channel by signing in
 * with Twitch. Nothing here crosses the relay: instance-private.
 */

/** GET /auth/twitch/link/available — can this instance verify right now? */
export const TwitchVerifyAvailabilitySchema = z
  .object({ available: z.boolean() })
  .strict();
export type TwitchVerifyAvailabilityDto = z.infer<
  typeof TwitchVerifyAvailabilitySchema
>;

/**
 * Copy carried in the callback's `?message=`. The server is the source; the
 * web only displays it. Never Twitch's own `error_description`.
 */
export const TWITCH_LINK_TAKEN_MESSAGE =
  'That Twitch account is already verified by another player.';
export const TWITCH_LINK_FAILED_MESSAGE =
  'Could not verify your Twitch account. Please try again.';
export const TWITCH_LINK_CANCELLED_MESSAGE =
  'Twitch verification was cancelled.';

/** 409 from `PUT /plugins/twitch/stream-links/me/twitch` on a verified row. */
export const TWITCH_LINK_LOCKED_MESSAGE =
  'Your Twitch channel is verified. Unlink it to change it.';

/**
 * ROK-2415 — GET /admin/settings/igdb/twitch-redirect-uri: the exact OAuth redirect
 * URL the server sends Twitch, shown on the IGDB / Twitch admin panel.
 */
export const TwitchRedirectUriResponseSchema = z.object({
  redirectUri: z.string().url(),
});
export type TwitchRedirectUriResponseDto = z.infer<
  typeof TwitchRedirectUriResponseSchema
>;
