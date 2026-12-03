/**
 * ROK-2153 — the "claim your character" extension point
 * (`EXTENSION_POINTS.HUB_CLAIM_PROVIDER`). Lives in its own file to keep
 * `extension-points.ts` under the max-lines cap; re-exported from there so
 * importers are unchanged.
 */
import type {
  GuildKind,
  HubClaimCandidate,
  HubClaimOptionsKind,
  HubClaimResult,
  UserRole,
} from '@raid-ledger/contract';

/** ROK-2153: the hub a claim provider is asked about (guild ⨝ game). */
export interface HubClaimHubRef {
  id: number;
  kind: GuildKind;
  gameSlug: string | null;
  gameIgdbId: number | null;
}

/** ROK-2153: who is asking, about which hub, and whether core sees them as a member. */
export interface HubClaimContext {
  actor: { id: number; role: UserRole };
  hub: HubClaimHubRef;
  viewerIsMember: boolean;
}

/** ROK-2153: a provider's raw status — core caps, ranks (`suggested`) and validates it. */
export interface HubClaimProviderStatus {
  viewerHasClaim: boolean;
  unclaimedCount: number;
  candidates: HubClaimCandidate[];
  claimOptions: HubClaimOptionsKind;
  /**
   * ROK-2153 N4: the provider's dismissal round (BG3: the active campaign,
   * e.g. `campaign-12`). A prompt dismissal hides the prompt only within the
   * same round. Omit for "dismissed once per hub, permanently".
   */
  dismissScope?: string;
}

/** ROK-2362 #10: a claim provider's hub welcome copy (see `HubClaimProvider.welcome`). */
export interface HubWelcomeCopy {
  description(hubName: string): string;
  claimHint: string;
}

/**
 * ROK-2153: one "claim your character" provider per plugin, keyed by plugin
 * slug under `EXTENSION_POINTS.HUB_CLAIM_PROVIDER`. Core serves
 * `guilds/:id/claim` through the single active provider whose `supports` is
 * true. Providers throw `HubClaimError(code)` (`api/src/guilds/claim/`).
 */
export interface HubClaimProvider {
  readonly pluginSlug: string;
  /**
   * ROK-2362 #10: the hub welcome embed's copy for the hubs this provider
   * serves. Omit it and those hubs get no welcome; a provider of an inactive
   * plugin is hidden, so its hubs get none either.
   */
  readonly welcome?: HubWelcomeCopy;
  supports(hub: HubClaimHubRef): boolean;
  status(ctx: HubClaimContext): Promise<HubClaimProviderStatus>;
  claim(
    ctx: HubClaimContext,
    candidateId: string,
    options: Record<string, unknown> | undefined,
  ): Promise<HubClaimResult>;
}
