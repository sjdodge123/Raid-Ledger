/**
 * ROK-2410 — where core pages render the registered profile stream-link parts
 * (`profile-stream-links.ts`). Rendered whether or not the registering plugin
 * is active (spec open question 1); nothing renders when no plugin registered.
 */
import type { JSX } from 'react';
import { getProfileStreamLinks, type ProfileStreamLinkIconsProps } from './profile-stream-links';

/** The Streaming card on Profile → Integrations. */
export function ProfileStreamLinksCard(): JSX.Element | null {
    const registration = getProfileStreamLinks();
    return registration ? <registration.parts.Card /> : null;
}

/** The member's channel icon links in the public profile header. */
export function ProfileStreamLinkIconsSlot({ userId, username }: ProfileStreamLinkIconsProps): JSX.Element | null {
    const registration = getProfileStreamLinks();
    return registration ? <registration.parts.LinkIcons userId={userId} username={username} /> : null;
}
