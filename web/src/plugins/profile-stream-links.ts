/**
 * Profile stream links (ROK-2410) — the host API through which a plugin puts a
 * member's streaming-channel links on the profile: the Streaming card on
 * Profile → Integrations and the channel icon row in a public profile's header.
 * A plugin registers through `PluginHandle.registerProfileStreamLinks`; core
 * renders them through `profile-stream-links-slot.tsx`. Core never imports a
 * plugin's code — `web/src/test/pelican-core-boundary.guard.test.ts` enforces that.
 *
 * UNLIKE a plugin slot, these parts render REGARDLESS of plugin status: links
 * are a member's own profile data and stay editable and visible with the
 * plugin switched off (ROK-2410 spec open question 1). A part that IS
 * plugin-gated (the Twitch live tint) checks the plugin status itself.
 */
import type { ComponentType } from 'react';

export interface ProfileStreamLinkIconsProps {
    userId: number;
    username: string;
}

export interface ProfileStreamLinksParts {
    /** The Streaming card on Profile → Integrations (`id="streaming-links"`). */
    Card: ComponentType;
    /** A member's channel icon links under their name on the public profile. */
    LinkIcons: ComponentType<ProfileStreamLinkIconsProps>;
}

export interface ProfileStreamLinksRegistration {
    pluginSlug: string;
    parts: ProfileStreamLinksParts;
}

/** One provider per app; re-registering replaces it (HMR). */
let current: ProfileStreamLinksRegistration | null = null;

/** @internal Called by `PluginHandle.registerProfileStreamLinks`. */
export function setProfileStreamLinks(pluginSlug: string, parts: ProfileStreamLinksParts): void {
    current = { pluginSlug, parts };
}

/** The registered provider, regardless of plugin status (see the header). */
export function getProfileStreamLinks(): ProfileStreamLinksRegistration | null {
    return current;
}

/** @internal Called by `clearRegistry` (tests). */
export function clearProfileStreamLinks(): void {
    current = null;
}
