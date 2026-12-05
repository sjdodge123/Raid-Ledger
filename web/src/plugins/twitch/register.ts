/**
 * ROK-2410 — the Twitch web plugin (stream links + live badge). The slug is
 * the api manifest id. Phase D registers the live-badge slot and the links
 * UI here; nothing hub-scoped (HUB_PLUGIN_MANIFESTS.twitch has no widgets or
 * tabs).
 */
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { registerPlugin } from '../plugin-registry';

/** Neutral registry colour, like Valheim, BG3 and Minecraft. */
registerPlugin(TWITCH_PLUGIN_ID, {
    icon: '📺',
    color: '#64748B',
    label: 'Twitch',
});
