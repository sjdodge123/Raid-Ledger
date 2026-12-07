import type { PluginSetup } from './plugin-setup.schema.js';

/**
 * ROK-2410 — what an admin sets up for the `twitch` plugin. Optional: without
 * the keys players can still add channel links, but nobody shows as live.
 * No `check` id: the api's per-requirement setup checks are not wired yet
 * (`plugin-registry.helpers.ts` leaves `setupStatus` absent).
 */
export const TWITCH_SETUP = {
  requirements: [
    {
      id: 'twitch-app',
      kind: 'admin_setting',
      title: 'Twitch app client ID and secret',
      instructions:
        '1. Create an app at dev.twitch.tv/console.\n2. Paste its Client ID and Client Secret into Admin → Integrations → IGDB / Twitch (the same keys power game data).\n3. Without them players can still add channel links, but nobody shows as live.',
      required: false,
      links: [
        {
          label: 'Twitch developer console',
          url: 'https://dev.twitch.tv/console/apps',
        },
      ],
    },
    {
      // ROK-2411. No `check`: a redirect URL registered on Twitch cannot be read from here.
      id: 'twitch-oauth-redirect',
      kind: 'other',
      title: 'Twitch OAuth redirect URL',
      instructions:
        '1. Copy the OAuth Redirect URL from Admin → Integrations → IGDB / Twitch.\n2. In your Twitch app (dev.twitch.tv/console), add it under OAuth Redirect URLs and save. Twitch only accepts https addresses (or localhost).\n3. Without it players cannot verify their Twitch channel, so go-live announcements stay off; links and live icons still work.',
      required: false,
      links: [
        {
          label: 'Twitch developer console',
          url: 'https://dev.twitch.tv/console/apps',
        },
      ],
    },
    {
      // ROK-2412 / ROK-2415. No `check`: per-requirement setup checks are not wired yet.
      id: 'twitch-stream-announcements-channel',
      kind: 'discord_channel',
      title: 'Discord channel for go-live announcements',
      instructions:
        '1. Open Admin → Discord → Channels (the Discord bot must be connected).\n2. Pick a text channel in Stream Announcements Channel.\n3. Leave it on None to turn go-live posts off; links and live icons still work.',
      required: false,
    },
  ],
} satisfies PluginSetup;
