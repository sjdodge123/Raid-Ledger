/**
 * ROK-2410 — the twitch plugin's public surface. Core pages never import it:
 * they render the card and the profile icons through the profile stream-links
 * host API (`register.ts` → `registerProfileStreamLinks`), which keeps link
 * editing and link icons on when the plugin is switched off (spec OQ1); only
 * live detection is plugin-gated.
 */
export { StreamLinksCard } from './stream-links-card';
export { StreamLinkIcons, type StreamLinkIconsProps } from './stream-link-icons';
export { ProfileStreamLinkIcons } from './profile-stream-link-icons';
