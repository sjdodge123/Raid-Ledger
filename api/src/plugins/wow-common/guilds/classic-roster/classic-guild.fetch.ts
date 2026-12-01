/**
 * ROK-2266 D4/D5 — realmed Classic guild roster + summary fetches.
 *
 * URL: `/data/wow/guild/{realm}/{guild}{suffix}` under `profile-{prefix}-{region}`
 * where the prefix comes from the hub's GAME row (never the realm). Outcomes:
 * 200 → found; 404 → `not_found`; 403 → `unavailable` (Blizzard refuses this
 * one guild — permanent, not an error, no Sentry); 429 → backoff then
 * `rate_limited`; any other non-2xx throws a 502.
 */
import { BadRequestException } from '@nestjs/common';
import { blizzardUpstreamError } from '../../blizzard-upstream-error';
import { getNamespacePrefixes } from '../../blizzard.constants';
import {
  GUILD_SLUG_RE,
  isRecord,
  type ForeverGuildMember,
} from '../../blizzard-forever-guild.helpers';
import {
  mapForeverGuildSummary,
  type ForeverGuildSummary,
} from '../../blizzard-forever-guild-summary.helpers';
import {
  fetchWithBackoff,
  realDelay,
  type DelayFn,
} from './classic-guild.backoff';
import type { ClassicRosterPrefix } from './classic-roster.gate';

/** Realm slug shape (D4): lowercase ASCII letters, digits, hyphens, 2–64. */
export const REALM_SLUG_RE = /^[a-z0-9-]{2,64}$/;

/** Blizzard API region — it lands in the hostname, so it is validated too. */
const REGION_RE = /^[a-z]{2}$/;

/** Which Classic guild to fetch. */
export interface ClassicGuildTarget {
  region: string;
  realmSlug: string;
  guildSlug: string;
  prefix: ClassicRosterPrefix;
}

/** A roster member: the Forever shape plus the member's own realm slug. */
export interface ClassicGuildMember extends ForeverGuildMember {
  realmSlug: string;
}

/** A Classic roster plus the body's `guild.id` (the D9 move guard). */
export interface ClassicGuildRoster {
  blizzardGuildId: number | null;
  members: ClassicGuildMember[];
}

/** Summary fields are read by the shared, tolerant Forever mapper. */
export type ClassicGuildSummary = ForeverGuildSummary;

/** Outcome of one Classic fetch (D5). */
export type ClassicFetchOutcome<T> =
  | { kind: 'found'; value: T }
  | { kind: 'not_found' }
  | { kind: 'unavailable' }
  | { kind: 'rate_limited' };

/** Injectables for a fetch: a logger for expected outcomes, the backoff wait. */
export interface ClassicFetchOptions {
  logger: { warn: (msg: string) => void };
  delay?: DelayFn;
}

/**
 * Build `…/data/wow/guild/{realm}/{guild}{suffix}?namespace=profile-{prefix}-{region}&locale=en_US`.
 * @param target - Realm, guild slug, region and game-row prefix.
 * @param suffix - `/roster`, or `''` for the summary.
 * @throws BadRequestException on a slug, realm or region outside its pattern.
 */
export function buildClassicGuildUrl(
  target: ClassicGuildTarget,
  suffix: string,
): string {
  const realm = target.realmSlug.toLowerCase();
  const guild = target.guildSlug.toLowerCase();
  const region = target.region.toLowerCase();
  // `.`/`..` survive encodeURIComponent and would let fetch normalise the path
  // to another Blizzard route (ROK-1928 review r1) — so whitelist, then encode.
  if (!GUILD_SLUG_RE.test(guild))
    throw new BadRequestException('Invalid guild slug');
  if (!REALM_SLUG_RE.test(realm))
    throw new BadRequestException('Invalid realm slug');
  if (!REGION_RE.test(region)) throw new BadRequestException('Invalid region');
  const { profile } = getNamespacePrefixes(target.prefix);
  const path = `${encodeURIComponent(realm)}/${encodeURIComponent(guild)}${suffix}`;
  return `https://${region}.api.blizzard.com/data/wow/guild/${path}?namespace=${profile}-${region}&locale=en_US`;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveIdOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function realmSlugOf(character: Record<string, unknown>): string | null {
  const { realm } = character;
  if (!isRecord(realm) || typeof realm.slug !== 'string') return null;
  const slug = realm.slug.trim().toLowerCase();
  return slug.length > 0 ? slug : null;
}

/** One raw entry → member, or null when name/level/rank/realm is missing. */
function mapClassicMember(entry: unknown): ClassicGuildMember | null {
  if (!isRecord(entry) || !isRecord(entry.character)) return null;
  const { character } = entry;
  const level = numberOrNull(character.level);
  const rank = numberOrNull(entry.rank);
  const realmSlug = realmSlugOf(character);
  if (typeof character.name !== 'string' || level === null) return null;
  if (rank === null || realmSlug === null) return null;
  const cls = character.playable_class;
  return {
    name: character.name,
    level,
    classId: isRecord(cls) ? numberOrNull(cls.id) : null,
    rank,
    blizzardId: numberOrNull(character.id),
    realmSlug,
  };
}

/**
 * Map a raw Classic roster body defensively (AC2).
 * @param body - Parsed JSON from the roster endpoint.
 */
export function mapClassicGuildRoster(body: unknown): ClassicGuildRoster {
  if (!isRecord(body)) return { blizzardGuildId: null, members: [] };
  const guild = isRecord(body.guild) ? body.guild : {};
  const raw = Array.isArray(body.members) ? body.members : [];
  const members: ClassicGuildMember[] = [];
  for (const entry of raw) {
    const member = mapClassicMember(entry);
    if (member) members.push(member);
  }
  return { blizzardGuildId: positiveIdOrNull(guild.id), members };
}

/** Shared status handling for both endpoints; `map` runs on a 200 body. */
async function fetchClassic<T>(
  target: ClassicGuildTarget,
  suffix: string,
  token: string,
  options: ClassicFetchOptions,
  map: (body: unknown) => T,
): Promise<ClassicFetchOutcome<T>> {
  const url = buildClassicGuildUrl(target, suffix);
  const res = await fetchWithBackoff(url, token, options.delay ?? realDelay);
  const label = `${target.realmSlug}/${target.guildSlug} (${target.prefix}-${target.region})`;
  if (res === 'rate_limited') {
    options.logger.warn(`Classic guild${suffix} rate limited for ${label}`);
    return { kind: 'rate_limited' };
  }
  if (res.status === 404) return { kind: 'not_found' };
  if (res.status === 403) {
    options.logger.warn(`Classic guild${suffix} refused (403) for ${label}`);
    return { kind: 'unavailable' };
  }
  if (!res.ok) {
    throw blizzardUpstreamError(
      res.status,
      'characters',
      `Blizzard API error (${res.status}). Please try again later.`,
    );
  }
  return { kind: 'found', value: map(await res.json()) };
}

/** Fetch a realmed Classic guild roster (D5 outcomes). */
export function fetchClassicGuildRoster(
  target: ClassicGuildTarget,
  token: string,
  options: ClassicFetchOptions,
): Promise<ClassicFetchOutcome<ClassicGuildRoster>> {
  return fetchClassic(target, '/roster', token, options, mapClassicGuildRoster);
}

/** Fetch a realmed Classic guild summary (D5 outcomes, D10). */
export function fetchClassicGuildSummary(
  target: ClassicGuildTarget,
  token: string,
  options: ClassicFetchOptions,
): Promise<ClassicFetchOutcome<ClassicGuildSummary>> {
  return fetchClassic(target, '', token, options, (body) =>
    mapForeverGuildSummary(body),
  );
}
