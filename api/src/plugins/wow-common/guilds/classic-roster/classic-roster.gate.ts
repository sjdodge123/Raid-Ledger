/**
 * ROK-2266 D2/D3 — which hubs the Classic guild roster sync serves.
 *
 * The flavour is read from the GAME row's `api_namespace_prefix`, never
 * inferred from the realm (S0: a wrong namespace answers with stale 200s).
 * MoP Classic (`classic`) is held and retail (`null`) is out, so only Era/SoD/HC
 * (`classic1x`) and TBC Anniversary (`classicann`) qualify. A realmless row is
 * never Classic, so a WoW: Forever hub can never pass this gate.
 */
import type { GuildSelect } from '../../../../drizzle/schema/guilds';

/** Namespace prefixes whose guilds get a Blizzard roster sync. */
export const CLASSIC_ROSTER_PREFIXES = ['classic1x', 'classicann'] as const;

/** One of {@link CLASSIC_ROSTER_PREFIXES}. */
export type ClassicRosterPrefix = (typeof CLASSIC_ROSTER_PREFIXES)[number];

/** The guild columns the gate reads. */
export type ClassicRosterGateRow = Pick<
  GuildSelect,
  'kind' | 'realmSlug' | 'guildSlug'
>;

/** True when `prefix` is a Classic roster flavour (narrows the type). */
export function isClassicRosterPrefix(
  prefix: string | null | undefined,
): prefix is ClassicRosterPrefix {
  return CLASSIC_ROSTER_PREFIXES.some((known) => known === prefix);
}

function hasText(value: string | null): boolean {
  return value !== null && value.trim().length > 0;
}

/**
 * True for a `wow_guild` hub on a Classic roster flavour that carries both a
 * home realm slug and a guild slug (AC4). Hidden / disbanded filtering is the
 * cron listing's job, not this gate's.
 * @param row - The hub's identity columns.
 * @param apiNamespacePrefix - The hub game's `api_namespace_prefix`.
 */
export function isClassicRosterHub(
  row: ClassicRosterGateRow,
  apiNamespacePrefix: string | null,
): boolean {
  return (
    row.kind === 'wow_guild' &&
    isClassicRosterPrefix(apiNamespacePrefix) &&
    hasText(row.realmSlug) &&
    hasText(row.guildSlug)
  );
}
