/**
 * ROK-2458 §1 "Open roles per event" — pure. Reuses THE definition of full
 * (`isEventAtCapacity`: non-bench roster assignments joined on the signup in
 * the event ≥ `resolveEventCapacity`), so the MOTD never lists an event that
 * signup auto-bench treats as full.
 */
import {
  MMO_SLOT_DEFAULTS,
  resolveEventCapacity,
} from '../../../events/signups-signup.helpers';
import type { OpenRole, OpenRoles } from './guild-motd-compose.helpers';

/** Occupied non-bench slots per roster role (`tank`, `healer`, `dps`, `flex`, `player`). */
export type RoleCounts = ReadonlyMap<string, number>;

export interface OpenRolesEvent {
  slotConfig: unknown;
  maxAttendees: number | null;
}

const MMO_ROLES: readonly OpenRole[] = ['tank', 'healer', 'dps'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A configured slot count, else the MMO default (same `??` rule as `computeSlotCapacity`). */
function slotsOf(
  cfg: Record<string, unknown>,
  role: OpenRole | 'flex',
): number {
  const v = cfg[role];
  return typeof v === 'number' ? v : MMO_SLOT_DEFAULTS[role];
}

function occupied(counts: RoleCounts): number {
  let n = 0;
  for (const [role, c] of counts) if (role !== 'bench') n += c;
  return n;
}

function mmoOpenRoles(
  cfg: Record<string, unknown>,
  counts: RoleCounts,
): OpenRoles | null {
  if ((counts.get('flex') ?? 0) < slotsOf(cfg, 'flex')) return 'any';
  const open = MMO_ROLES.filter((r) => (counts.get(r) ?? 0) < slotsOf(cfg, r));
  return open.length > 0 ? open : null;
}

/**
 * The event's open roles for the MOTD, or null when it is full (not listed).
 * Unlimited → `any`; MMO → each role with room (`any` when a flex slot has
 * room, Q1); generic / `maxAttendees` only → `any` while not full.
 */
export function openRolesFor(
  event: OpenRolesEvent,
  counts: RoleCounts,
): OpenRoles | null {
  const slotConfig = isRecord(event.slotConfig) ? event.slotConfig : null;
  const capacity = resolveEventCapacity({
    slotConfig,
    maxAttendees: event.maxAttendees,
  });
  if (capacity === null) return 'any';
  if (occupied(counts) >= capacity) return null;
  if (slotConfig?.type === 'mmo') return mmoOpenRoles(slotConfig, counts);
  return 'any';
}
