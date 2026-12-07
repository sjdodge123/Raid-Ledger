import type { ComponentType } from 'react';
import type { CharacterIdentityProvider } from './character-identity';
import type { CalendarLayer, CalendarLayerRegistration } from './calendar-layer';
import type { HubModule, HubModuleRegistration, HubTab } from './hub-module';
import { addGameServerProvider, clearGameServerProviders } from './game-server-status';
import { addEventReportLinkPredicate, clearEventReportLinkPredicates, type EventReportLinkPredicate } from './event-report-links';
import { addEventPlanPrefillProvider, clearEventPlanPrefillProviders, type EventPlanPrefillHook } from './event-plan-prefill';
import { addHubGameWidget, clearHubGameWidgets, type HubGameWidget } from './hub-game-widgets';
import { addHubGameTab, clearHubGameTabs } from './hub-game-tabs';
import { addGgCard, type GgCardRegistration } from './gg-cards';
import { addAdminGeneralNavItems, clearAdminGeneralNavItems } from './admin-nav-items';
import type { NavItem } from '../components/admin/admin-nav-data';
import {
    addHubCompanionPrompt, clearHubCompanionPrompts, type HubCompanionPrompt,
} from '../components/hub/companion/hub-companion-prompts';
import {
    addHubClaimProvider, clearHubClaimProviders, type HubClaimProvider,
} from '../components/hub/claim/hub-claim-providers';
import { addLfgGrouping, clearLfgGroupings, type LfgGrouping } from './lfg-grouping';
import { clearProfileStreamLinks, setProfileStreamLinks, type ProfileStreamLinksParts } from './profile-stream-links';

/** All plugin slot names — each corresponds to a page location */
export type PluginSlotName =
    | 'character-detail:sections'
    | 'character-detail:header-badges'
    /** Owner-only actions in the character page header (ROK-1724). */
    | 'character-detail:owner-actions'
    /** Admin-only actions in the character page header (ROK-1756); context `{ characterId, name, addonLinked }`. */
    | 'character-detail:admin-actions'
    /** ROK-2149: actions on a read-only roster-member page (claim CTA); context `{ hubId, rosterMemberId, canClaim, fromClaim, gameId, name, layout, … }`. */
    | 'character-detail:read-only-actions'
    /** Actions above the Add Character form, create only (ROK-1738); context `{ onClose, gameSlug }`. */
    | 'character-create:header-actions'
    | 'character-create:import-form'
    | 'character-create:inline-import'
    /** WoW armory import on the invite page's character step (ROK-2357); context `{ gameVariant, defaultRealm, onSuccess }`. */
    | 'invite:character-import'
    /** Instance browser on the event form (ROK-2359: core passes the game slug, the plugin derives its variant); context `{ gameSlug, contentType, selectedInstances, onInstancesChange }`. */
    | 'event-create:content-browser'
    /** Core "Hub" picker on the event form (ROK-2071, was the WoW Guild field of ROK-1787); context `{ gameId, guildId, onGuildChange, dropUnlisted }`. */
    | 'event-create:hub-field'
    | 'event-detail:content-sections'
    | 'event-detail:signup-warnings'
    | 'admin-settings:integration-cards'
    | 'admin-settings:plugin-content'
    | 'profile:character-actions'
    | 'character-card:badges'
    /** WoW class icon on core character/roster cards (ROK-2359); context `{ characterClass, iconClassName, gameId }` — no icon unless `gameId` is a WoW game (ROK-2407). */
    | 'character-card:class-icon'
    /** Profession pills in a core card's meta row (ROK-2359); context `{ professions, separator? }`. */
    | 'character-card:professions'
    /** Desktop header links after the core NAV_LINKS (ROK-1785); context `{ pathname }`. Signed-in only. */
    | 'nav:primary-links'
    /** First block of the phone More drawer (ROK-1785); context `{ onClose }`. Signed-in only. */
    | 'nav:drawer-top'
    /** Items at the top of the header user (avatar) menu, shown from md (ROK-1785); context `{ onClose }`. Signed-in only. */
    | 'user-menu:items'
    /** Cards above New Members on /players (ROK-1785); no context. */
    | 'players:header-cards'
    /** Plugin sections on the game detail page (ROK-1785); context `{ gameId, gameSlug }`. */
    | 'game-detail:sections'
    /** Extra control on one Pelican admin server row (ROK-1833); context `{ serverId, gameId, serverName, inline? }` — `inline` in the ≥1024px table cell, absent in the phone card. */
    | 'pelican-server:row-extras'
    /** A member's LIVE badge, an external link to their stream (ROK-2410); context `{ userId, username, placement: 'profile' | 'player-card' | 'roster' }` — `username` names the link. Signed-in only. */
    | 'user:live-badge'
    /** Extra channel pickers on Admin → Discord → Channels, under Lineup Channel and only while the bot is connected (ROK-2415); context `{ channels }` — the guild's text channels. */
    | 'admin-discord-channels:selectors';

export interface PluginBadgeMeta {
    /** Emoji string, or image URL (starting with "/" or "http") */
    icon: string;
    /** Optional smaller image URL for compact badge contexts */
    iconSmall?: string;
    color: string;
    label: string;
}

export interface SlotRegistration {
    pluginSlug: string;
    slotName: PluginSlotName;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    component: ComponentType<any>;
    priority: number;
}

/** Handle returned by registerPlugin() — all slot registrations must go through this */
export interface PluginHandle {
    readonly slug: string;
    registerSlot(
        slotName: PluginSlotName,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        component: ComponentType<any>,
        priority?: number,
    ): void;
    /** Register this plugin's manual-character identity rules for each of `provider.gameSlugs` (ROK-1733). */
    registerCharacterIdentity<V>(provider: CharacterIdentityProvider<V>): void;
    /** Register a calendar layer (windows + markers) drawn only while this plugin is active (ROK-1774). */
    registerCalendarLayer(layer: CalendarLayer): void;
    /** Declare that this plugin feeds `GET /game-servers/status` — core asks for statuses only while it is active (ROK-1776). */
    registerGameServerProvider(): void;
    /** Declare which of this plugin's games take a report link on the event page — core shows the Logs card only for those, while this plugin is active. */
    registerEventReportLinks(supports: EventReportLinkPredicate): void;
    /** Resolve a Create Event plan link (dungeon pre-fill + invite names) while this plugin is active (ROK-2215). One provider per app. */
    registerEventPlanPrefill(usePrefill: EventPlanPrefillHook): void;
    /** Register this plugin's hub module — the tabs, widgets, member columns and hero pills for one `kind` (ROK-1830). */
    registerHubModule(module: HubModule): void;
    /** Add a game-scoped Overview widget to every hub of `widget.games` (ROK-1909). Re-registering an id replaces it. */
    registerHubWidget(widget: HubGameWidget): void;
    /** Add a tab to every hub (any kind) whose `page.guild.gameSlug` is in `gameSlugs`, shown while this plugin is active (ROK-1912). */
    registerHubGameTab(gameSlugs: readonly string[], tab: HubTab): void;
    /**
     * Ask core to show the "install the Companion" card first in the Overview of every hub of
     * `prompt.games` × `prompt.kinds` while this plugin is active (ROK-2056). `requirementId`
     * must name a setup requirement in this plugin's manifest that carries `rlCompanion`.
     */
    registerHubCompanionPrompt(prompt: HubCompanionPrompt): void;
    /**
     * Serve the core "claim your character" prompt on every hub of `provider.games` ×
     * `provider.kinds` while this plugin is active (ROK-2153). One per plugin; the manifest
     * must declare a `claim-provider` behaviour and the api must register the matching provider.
     */
    registerHubClaimProvider(provider: HubClaimProvider): void;
    /**
     * Render this plugin's "GG <year>" card `card.id` (ROK-2187). Shown only while this plugin is
     * active and the stored payload parses with `card.schema`; the manifest must declare a
     * `gg-card` behaviour with the same id (ownership guard).
     */
    registerGgCard<P>(card: GgCardRegistration<P>): void;
    /** Add rows to Admin → General (after Logs) for this plugin's pages, shown only while it is active (ROK-2099). */
    registerAdminGeneralNavItems(items: readonly NavItem[]): void;
    /**
     * Split the LFG of `grouping.gameSlugs` into several groups and render their extra UI, only
     * while this plugin is active (ROK-2352). The manifest must declare an `lfg-grouping`
     * behaviour with the same id (ownership guard); the api registers the matching adapter.
     */
    registerLfgGrouping(grouping: LfgGrouping): void;
    /**
     * Put this plugin's stream-link editor card and profile link icons on the profile (ROK-2410).
     * Unlike a slot these render REGARDLESS of plugin status (links are member profile data, spec
     * OQ1) — a plugin-gated part checks the status itself. One provider per app.
     */
    registerProfileStreamLinks(parts: ProfileStreamLinksParts): void;
}

/** A character-identity provider and the plugin that owns it — filtered by active plugin like a slot. */
export interface CharacterIdentityRegistration {
    pluginSlug: string;
    provider: CharacterIdentityProvider;
}

/** Module-level registry — populated at import time by plugin register files */
const registry: SlotRegistration[] = [];

/** Badge metadata keyed by plugin slug */
const badgeRegistry = new Map<string, PluginBadgeMeta>();

/** Character-identity providers keyed by game slug — one provider per game */
const identityRegistry = new Map<string, CharacterIdentityRegistration>();

/** Calendar layers keyed by `layer.key` — re-registering a key replaces it (HMR) */
const layerRegistry = new Map<string, CalendarLayerRegistration>();

/** Hub modules keyed by `module.kind` — re-registering a kind replaces it (HMR) */
const hubModuleRegistry = new Map<string, HubModuleRegistration>();

/** Set by the first `useCalendarLayers` render: its hook order depends on this list staying fixed. */
let layersFrozen = false;

/** @internal Called by `useCalendarLayers` — after this, a NEW layer key throws in dev and is ignored in prod. */
export function freezeCalendarLayers(): void {
    layersFrozen = true;
}

function addCalendarLayer(registration: CalendarLayerRegistration): void {
    const { key } = registration.layer;
    if (layersFrozen && !layerRegistry.has(key)) {
        if (import.meta.env.DEV) {
            throw new Error(
                `Calendar layer "${key}" was registered after the calendar first rendered. ` +
                'Register layers at plugin import time — a late layer would change hook order.',
            );
        }
        return;
    }
    layerRegistry.set(key, registration);
}

/** The handle methods that feed the core event pages (report links, plan pre-fill). */
function eventPageMethods(slug: string): Pick<PluginHandle, 'registerEventReportLinks' | 'registerEventPlanPrefill'> {
    return {
        registerEventReportLinks: (supports) => addEventReportLinkPredicate(slug, supports),
        registerEventPlanPrefill: (usePrefill) => addEventPlanPrefillProvider(slug, usePrefill),
    };
}

/**
 * Register a plugin with badge metadata and receive a handle for slot registration.
 * Plugins MUST call this before registering any slots — the handle enforces this contract.
 */
export function registerPlugin(slug: string, badge: PluginBadgeMeta): PluginHandle {
    badgeRegistry.set(slug, badge);

    return {
        slug,
        registerSlot(slotName, component, priority = 0) {
            registerSlotComponent({ pluginSlug: slug, slotName, component, priority });
        },
        registerCharacterIdentity(provider) {
            // Core treats the provider's form value as opaque (V = unknown).
            const opaque = provider as unknown as CharacterIdentityProvider;
            for (const gameSlug of provider.gameSlugs) {
                identityRegistry.set(gameSlug, { pluginSlug: slug, provider: opaque });
            }
        },
        registerCalendarLayer: (layer) => addCalendarLayer({ pluginSlug: slug, layer }),
        registerGameServerProvider: () => addGameServerProvider(slug),
        ...eventPageMethods(slug),
        registerHubModule(module) {
            hubModuleRegistry.set(module.kind, { pluginSlug: slug, module });
        },
        registerHubWidget: (widget) => addHubGameWidget(slug, widget),
        registerHubGameTab: (gameSlugs, tab) => addHubGameTab(slug, gameSlugs, tab),
        registerHubCompanionPrompt: (prompt) => addHubCompanionPrompt(slug, prompt),
        registerHubClaimProvider: (provider) => addHubClaimProvider(slug, provider),
        registerGgCard: (card) => addGgCard(slug, card),
        registerAdminGeneralNavItems: (items) => addAdminGeneralNavItems(slug, items),
        registerLfgGrouping: (grouping) => addLfgGrouping(slug, grouping),
        registerProfileStreamLinks: (parts) => setProfileStreamLinks(slug, parts),
    };
}

/** The identity registration for a game slug, regardless of plugin status — callers filter by active plugin. */
export function getCharacterIdentityRegistration(gameSlug: string): CharacterIdentityRegistration | undefined {
    return identityRegistry.get(gameSlug);
}

/** Every identity registration (one per game slug), regardless of plugin status. */
export function getCharacterIdentityRegistrations(): readonly CharacterIdentityRegistration[] {
    return [...identityRegistry.values()];
}

/** Every calendar layer in registration order, regardless of plugin status — callers filter by active plugin. */
export function getCalendarLayerRegistrations(): readonly CalendarLayerRegistration[] {
    return [...layerRegistry.values()];
}

/** Every hub module (one per kind), regardless of plugin status — callers filter by active plugin. */
export function getHubModuleRegistrations(): readonly HubModuleRegistration[] {
    return [...hubModuleRegistry.values()];
}

export function getPluginBadge(slug: string): PluginBadgeMeta | undefined {
    return badgeRegistry.get(slug);
}

/** @internal Used by PluginHandle.registerSlot — prefer using the handle pattern */
export function registerSlotComponent(registration: SlotRegistration): void {
    // De-duplicate: replace existing registration for the same plugin+slot
    // to prevent HMR from accumulating duplicate entries (ROK-206)
    const existingIndex = registry.findIndex(
        (r) =>
            r.pluginSlug === registration.pluginSlug &&
            r.slotName === registration.slotName &&
            r.component === registration.component,
    );
    if (existingIndex !== -1) {
        registry[existingIndex] = registration;
    } else {
        registry.push(registration);
    }
    registry.sort((a, b) => a.priority - b.priority);
}

export function getSlotRegistrations(slotName: PluginSlotName): readonly SlotRegistration[] {
    return registry.filter((r) => r.slotName === slotName);
}

export function clearRegistry(): void {
    registry.length = 0;
    badgeRegistry.clear();
    identityRegistry.clear();
    layerRegistry.clear();
    hubModuleRegistry.clear();
    clearHubGameWidgets();
    clearHubGameTabs();
    clearHubCompanionPrompts();
    clearHubClaimProviders();
    layersFrozen = false;
    clearGameServerProviders();
    clearEventReportLinkPredicates();
    clearEventPlanPrefillProviders();
    clearAdminGeneralNavItems();
    clearLfgGroupings();
    clearProfileStreamLinks();
}

/** Returns true if the icon string represents an image URL (starts with "/" or "http") */
export function isImageIcon(icon: string): boolean {
    return icon.startsWith('/') || icon.startsWith('http');
}
