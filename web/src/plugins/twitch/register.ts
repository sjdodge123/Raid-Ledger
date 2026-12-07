/**
 * ROK-2410 — the Twitch web plugin (stream links + live badge). The slug is
 * the api manifest id. It registers the live-badge slot and, through the
 * profile stream-links host API (`../profile-stream-links.ts`), the links UI;
 * nothing hub-scoped (HUB_PLUGIN_MANIFESTS.twitch has no widgets or tabs).
 */
import { TWITCH_PLUGIN_ID } from '@raid-ledger/contract';
import { registerPlugin } from '../plugin-registry';
import { TwitchLiveBadgeSlot } from './twitch-live-badge-slot';
import { StreamLinksCard } from './stream-links-card';
import { ProfileStreamLinkIcons } from './profile-stream-link-icons';
import { StreamAnnounceChannelSelector } from './stream-announce-channel-selector';

/** Neutral registry colour, like Valheim, BG3 and Minecraft. */
const twitch = registerPlugin(TWITCH_PLUGIN_ID, {
    icon: '📺',
    color: '#64748B',
    label: 'Twitch',
});

/** The LIVE badge on the profile, Players cards and roster rows — gone while the plugin is off. */
twitch.registerSlot('user:live-badge', TwitchLiveBadgeSlot);

/**
 * The Streaming card and the profile channel icons — rendered by core whether or
 * not the plugin is on (spec OQ1); only the live tint inside the icons is gated.
 */
twitch.registerProfileStreamLinks({ Card: StreamLinksCard, LinkIcons: ProfileStreamLinkIcons });

/** ROK-2415 — the go-live channel picker on Admin → Discord → Channels (gone while the plugin is off). */
twitch.registerSlot('admin-discord-channels:selectors', StreamAnnounceChannelSelector);
