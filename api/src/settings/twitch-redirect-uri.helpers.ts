/**
 * ROK-2411 / ROK-2415 — the ONE derivation of the Twitch OAuth redirect URL.
 *
 * Core owns it: the admin IGDB / Twitch panel shows it (the same Twitch app
 * is the core IGDB credential, so it must answer with the twitch plugin off),
 * and the twitch plugin's verify hop and code exchange send it to Twitch.
 * Both read it from here, so the value is byte-identical everywhere.
 */
import {
  getClientUrl,
  resolveDiscordCallbackUrl,
  type SettingsCore,
} from './settings-bot.helpers';
import { apiBaseFromDiscordCallback } from './settings-google-signin.helpers';

/** Nest route of the Twitch link callback (API-relative). */
export const TWITCH_LINK_CALLBACK_PATH = '/auth/twitch/link/callback';

/** The API base the Discord callback uses + `/auth/twitch/link/callback`. */
export function twitchLinkRedirectUri(
  discordCallbackUrl: string,
  clientUrl: string,
): string {
  const base = apiBaseFromDiscordCallback(discordCallbackUrl, clientUrl);
  return `${base}${TWITCH_LINK_CALLBACK_PATH}`;
}

/** Resolve the redirect URL from the saved settings (env fallbacks apply). */
export async function resolveTwitchLinkRedirectUri(
  settings: SettingsCore,
): Promise<string> {
  const [discordCallback, clientUrl] = await Promise.all([
    resolveDiscordCallbackUrl(settings),
    getClientUrl(settings),
  ]);
  return twitchLinkRedirectUri(discordCallback, clientUrl);
}
