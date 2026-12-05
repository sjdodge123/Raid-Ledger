/**
 * ROK-2410 — the Twitch web plugin (stream links + live badge). The slug is
 * the api manifest id. Phase D registers the live-badge slot and the links
 * UI here; nothing hub-scoped (HUB_PLUGIN_MANIFESTS.twitch has no widgets or
 * tabs).
 */
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { registerPlugin } from '../plugin-registry';
import { TwitchLiveBadgeSlot } from './twitch-live-badge-slot';

/** Neutral registry colour, like Valheim, BG3 and Minecraft. */
const twitch = registerPlugin(TWITCH_PLUGIN_ID, {
    icon: '📺',
    color: '#64748B',
    label: 'Twitch',
});

/** The LIVE badge on the profile, Players cards and roster rows — gone while the plugin is off. */
twitch.registerSlot('user:live-badge', TwitchLiveBadgeSlot);
