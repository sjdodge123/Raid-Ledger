import { HUB_PLUGIN_MANIFESTS } from '@raid-ledger/contract';
import type { PluginManifest } from '../plugin-host/plugin-manifest.interface';
import { TWITCH_PLUGIN_ID } from './twitch.constants';

/**
 * Twitch plugin (ROK-2410): players' streaming links (Twitch, YouTube, Kick)
 * and the Twitch live badge. Auto-installed active like Discord, and an admin
 * may switch it off — so never `builtIn`. Link editing keeps working while it
 * is off; only live status stops.
 */
export const TWITCH_MANIFEST: PluginManifest = {
  id: TWITCH_PLUGIN_ID,
  name: 'Twitch',
  version: '1.0.0',
  description:
    "Streaming links on player profiles and a live badge while a player is live on Twitch.",
  author: { name: 'Raid Ledger' },
  capabilities: [],
  settingKeys: [],
  hub: HUB_PLUGIN_MANIFESTS.twitch,
};
