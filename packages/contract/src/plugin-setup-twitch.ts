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
        '1. Create an app at dev.twitch.tv/console (any OAuth redirect URL works for now).\n2. Paste its Client ID and Client Secret into Admin → Integrations → IGDB / Twitch (the same keys power game data).\n3. Without them players can still add channel links, but nobody shows as live.',
      required: false,
      links: [
        {
          label: 'Twitch developer console',
          url: 'https://dev.twitch.tv/console/apps',
        },
      ],
    },
  ],
} satisfies PluginSetup;
