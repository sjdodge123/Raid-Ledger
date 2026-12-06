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
        '1. Create an app at dev.twitch.tv/console (its OAuth redirect URL is the next step).\n2. Paste its Client ID and Client Secret into Admin → Integrations → IGDB / Twitch (the same keys power game data).\n3. Without them players can still add channel links, but nobody shows as live.',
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
      title: 'Twitch redirect URL for channel verification',
      instructions:
        '1. Open your Twitch app (the one whose Client ID is in Admin → Integrations → IGDB / Twitch).\n2. Add OAuth Redirect URL: <your Raid Ledger address>/api/auth/twitch/link/callback (https only).\n3. Without it players cannot verify their channel, so go-live announcements stay off; links and live icons still work.',
      required: false,
      links: [
        {
          label: 'Twitch developer console',
          url: 'https://dev.twitch.tv/console/apps',
        },
      ],
    },
    {
      // ROK-2412. No `check`: per-requirement setup checks are not wired yet.
      id: 'twitch-stream-announcements-channel',
      kind: 'discord_channel',
      title: 'Discord channel for go-live announcements',
      instructions:
        '1. Pick a Discord text channel for "now live" posts.\n2. Bind it with the Stream Announcements purpose: /bind in that channel, or Admin → Discord → Channel Bindings.\n3. Without a bound channel, go-live posts have nowhere to go; links and live icons still work.',
      required: false,
    },
  ],
} satisfies PluginSetup;
