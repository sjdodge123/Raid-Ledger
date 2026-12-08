/**
 * Signup flow helpers for SignupsService.
 * Contains insert, duplicate handling, auto-bench, and new signup logic.
 * Extracted from signups.service.ts for file size compliance (ROK-719).
 */
import { eq, and, sql } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import { rosterJoinOnSignupInEvent } from './roster-assignment-scope.helpers';
import { defined } from '../common/defined.helpers';
import type {
  CreateSignupDto,
  CreateDiscordSignupDto,
} from '@raid-ledger/contract';
import type {
  Tx,
  EventRow,
  SignupRow,
  SignupTxParams,
} from './signups.service.types';
import {
  hasDisplaceableTentative,
  type IncomingSignupRoles,
} from './signups-tentative-capacity.helpers';

/**
 * Shared MMO slot defaults used across capacity and roster-query helpers.
 * An unset `flex` means 0 everywhere (operator ruling 2026-12-08, ROK-2435):
 * the roster query renders no flex slots for it, so capacity must not count any.
 */
export const MMO_SLOT_DEFAULTS = {
  tank: 2,
  healer: 4,
  dps: 14,
  flex: 0,
  bench: 0,
} as const;

/** Compute the total non-bench capacity from a slotConfig object. */
export function computeSlotCapacity(
  slotConfig: Record<string, unknown>,
): number | null {
  const type = slotConfig.type as string;
  if (type === 'mmo') {
    const tank = (slotConfig.tank as number) ?? MMO_SLOT_DEFAULTS.tank;
    const healer = (slotConfig.healer as number) ?? MMO_SLOT_DEFAULTS.healer;
    const dps = (slotConfig.dps as number) ?? MMO_SLOT_DEFAULTS.dps;
    const flex = (slotConfig.flex as number) ?? MMO_SLOT_DEFAULTS.flex;
    return tank + healer + dps + flex;
  }
  if (type === 'generic') {
    return (slotConfig.player as number) ?? null;
  }
  return null;
}

/**
 * Pure capacity check (no tentative displacement): a bench request is never
 * auto-benched, otherwise "full" per `isEventAtCapacity`. Signup paths that
 * run allocation use `resolveAutoBench` instead. NO signup path calls this
 * any more (ROK-2203: anonymous PUG invites now go through `signupDiscord`);
 * it remains as the capacity-only premise pinned by the ROK-626/ROK-2054
 * specs. Never wire a new signup path to it — it skips displacement.
 */
export async function checkAutoBench(
  tx: Tx,
  eventRow: EventRow,
  eventId: number,
  dto?: CreateSignupDto,
): Promise<boolean> {
  if (dto?.slotRole === 'bench') return false;
  return isEventAtCapacity(tx, eventRow, eventId);
}

/**
 * Whether the event's occupied, non-bench roster slots have reached its cap
 * (`resolveEventCapacity`; no cap ⇒ never full). This is THE definition of
 * "full": signup auto-bench uses it via `resolveAutoBench`, and the lineup
 * EVENT CREATED card (ROK-2054) uses it for its "full" copy, so the two cannot
 * drift. A signup with no roster assignment (an unassigned MMO voter) or a
 * bench assignment does not occupy a slot.
 */
export async function isEventAtCapacity(
  tx: Tx,
  eventRow: Pick<EventRow, 'slotConfig' | 'maxAttendees'>,
  eventId: number,
): Promise<boolean> {
  const capacity = resolveEventCapacity(eventRow);
  if (capacity === null) return false;
  const [countRow] = await tx
    .select({ count: sql<number>`count(*)` })
    .from(schema.eventSignups)
    .innerJoin(schema.rosterAssignments, rosterJoinOnSignupInEvent())
    .where(
      and(
        eq(schema.eventSignups.eventId, eventId),
        sql`${schema.rosterAssignments.role} != 'bench'`,
      ),
    );
  const { count } = defined(countRow, 'signup count row');
  return Number(count) >= capacity;
}

/**
 * THE auto-bench rule for every signup path (ROK-1729, ROK-2203): a full
 * roster benches the newcomer UNLESS it may bump a tentative occupant from a
 * role it prefers — then allocation runs and ROK-459 displacement makes room.
 * A bench request is never auto-benched (it is placed on the bench directly).
 */
export async function resolveAutoBench(
  tx: Tx,
  eventRow: Pick<EventRow, 'slotConfig' | 'maxAttendees'>,
  eventId: number,
  req: IncomingSignupRoles,
): Promise<boolean> {
  if (req.slotRole === 'bench') return false;
  if (!(await isEventAtCapacity(tx, eventRow, eventId))) return false;
  return !(await hasDisplaceableTentative(tx, eventRow, eventId, req));
}

/** Auto-bench decision for the web/API signup flow (shared rule above). */
export async function checkSignupAutoBench(
  p: Pick<SignupTxParams, 'tx' | 'eventRow' | 'eventId' | 'userId' | 'dto'>,
): Promise<boolean> {
  return resolveAutoBench(p.tx, p.eventRow, p.eventId, {
    slotRole: p.dto?.slotRole,
    preferredRoles: p.dto?.preferredRoles,
    userId: p.userId,
  });
}

/**
 * Auto-bench decision for an anonymous Discord signup (ROK-2203) — the same
 * rule as the web path; a tentative newcomer never bumps a tentative peer.
 */
export async function checkDiscordSignupAutoBench(
  tx: Tx,
  eventRow: Pick<EventRow, 'slotConfig' | 'maxAttendees'>,
  eventId: number,
  dto: CreateDiscordSignupDto,
): Promise<boolean> {
  return resolveAutoBench(tx, eventRow, eventId, {
    slotRole: dto.role,
    preferredRoles: dto.preferredRoles,
    tentative: dto.status === 'tentative',
  });
}

/**
 * Resolve the total non-bench capacity for an event.
 * Prefers slotConfig (MMO/generic) over maxAttendees.
 * Shared by: signup flow (auto-bench), notification relevance, departure-grace.
 */
export function resolveEventCapacity(
  event: Pick<EventRow, 'slotConfig' | 'maxAttendees'>,
): number | null {
  const slotConfig = event.slotConfig as Record<string, unknown> | null;
  if (slotConfig) return computeSlotCapacity(slotConfig);
  return event.maxAttendees ?? null;
}

/**
 * Insert a new signup row for a user.
 * @param discordId - Optional Discord snowflake to populate discordUserId
 *   on the signup row (ROK-985). Enables dual-identifier voice matching.
 */
export async function insertSignupRow(
  tx: Tx,
  eventId: number,
  userId: number,
  dto?: CreateSignupDto,
  discordId?: string | null,
) {
  const hasCharacter = !!dto?.characterId;
  return tx
    .insert(schema.eventSignups)
    .values({
      eventId,
      userId,
      note: dto?.note ?? null,
      characterId: dto?.characterId ?? null,
      confirmationStatus: hasCharacter ? 'confirmed' : 'pending',
      status: 'signed_up',
      preferredRoles: dto?.preferredRoles ?? null,
      ...(discordId ? { discordUserId: discordId } : {}),
    })
    .onConflictDoNothing({
      target: [schema.eventSignups.eventId, schema.eventSignups.userId],
    })
    .returning();
}

/** Back-fill discordUserId on a signup that predates the user's Discord link (ROK-985). */
export async function repairSignupDiscordId(
  tx: Tx,
  existing: typeof schema.eventSignups.$inferSelect,
  user?: { discordId: string | null } | null,
): Promise<void> {
  if (existing.discordUserId || !user?.discordId) return;
  // Guard: skip if another signup for this event already has this discordUserId
  // (e.g., user also signed up anonymously via Discord bot)
  const [conflict] = await tx
    .select({ id: schema.eventSignups.id })
    .from(schema.eventSignups)
    .where(
      and(
        eq(schema.eventSignups.eventId, existing.eventId),
        eq(schema.eventSignups.discordUserId, user.discordId),
      ),
    )
    .limit(1);
  if (conflict) return;
  await tx
    .update(schema.eventSignups)
    .set({ discordUserId: user.discordId })
    .where(eq(schema.eventSignups.id, existing.id));
}

export async function fetchExistingSignup(
  tx: Tx,
  eventId: number,
  userId: number,
) {
  const [existing] = await tx
    .select()
    .from(schema.eventSignups)
    .where(
      and(
        eq(schema.eventSignups.eventId, eventId),
        eq(schema.eventSignups.userId, userId),
      ),
    )
    .limit(1);
  return existing;
}

export function isCancelledStatus(status: string): boolean {
  return (
    status === 'roached_out' || status === 'declined' || status === 'departed'
  );
}

export function buildReactivationFields(
  existing: SignupRow,
  dto: CreateSignupDto | undefined,
  hasCharacter: boolean,
) {
  return {
    status: 'signed_up' as const,
    confirmationStatus: hasCharacter
      ? ('confirmed' as const)
      : ('pending' as const),
    note: dto?.note ?? existing.note,
    characterId: dto?.characterId ?? null,
    preferredRoles: dto?.preferredRoles ?? null,
    attendanceStatus: null,
    attendanceRecordedAt: null,
    roachedOutAt: null,
    // ROK-2293: the caller only reaches here for a cancelled row.
    activatedAt: new Date(),
  };
}

/**
 * Flip a departed/declined/roached-out signup back to signed_up (mutating
 * `existing` in place). Returns true iff the row was reactivated, so callers
 * can re-slot the member and emit SIGNUP_EVENTS.UPDATED (ROK-1769).
 */
export async function reactivateIfCancelled(
  tx: Tx,
  existing: SignupRow,
  dto: CreateSignupDto | undefined,
  hasCharacter: boolean,
): Promise<boolean> {
  if (!isCancelledStatus(existing.status)) return false;
  const fields = buildReactivationFields(existing, dto, hasCharacter);
  await tx
    .update(schema.eventSignups)
    .set(fields)
    .where(eq(schema.eventSignups.id, existing.id));
  Object.assign(existing, fields);
  return true;
}

export async function updatePreferredRolesIfNeeded(
  tx: Tx,
  existing: SignupRow,
  dto?: CreateSignupDto,
): Promise<boolean> {
  if (isCancelledStatus(existing.status)) return false;
  if (!dto?.preferredRoles || dto.preferredRoles.length === 0) return false;
  const oldRoles = existing.preferredRoles ?? [];
  const sorted = [...dto.preferredRoles].sort();
  const oldSorted = [...oldRoles].sort();
  const same =
    sorted.length === oldSorted.length &&
    sorted.every((r, i) => r === oldSorted[i]);
  if (same) return false;
  await tx
    .update(schema.eventSignups)
    .set({ preferredRoles: dto.preferredRoles })
    .where(eq(schema.eventSignups.id, existing.id));
  existing.preferredRoles = dto.preferredRoles;
  return true;
}

export function shouldUseAutoAllocation(
  eventRow: EventRow,
  signup: SignupRow,
  dto: CreateSignupDto | undefined,
  autoBench: boolean,
): boolean {
  const slotConfig = eventRow.slotConfig as Record<string, unknown> | null;
  if (slotConfig?.type !== 'mmo' || autoBench || dto?.slotRole === 'bench')
    return false;
  const hasPrefs = signup.preferredRoles && signup.preferredRoles.length > 0;
  const hasSingleRole = !hasPrefs && !!dto?.slotRole;
  return hasPrefs || hasSingleRole;
}

export function shouldUseAutoAllocationNew(
  eventRow: EventRow,
  dto: CreateSignupDto | undefined,
  autoBench: boolean,
): boolean {
  const slotConfig = eventRow.slotConfig as Record<string, unknown> | null;
  if (slotConfig?.type !== 'mmo' || autoBench || dto?.slotRole === 'bench')
    return false;
  const hasPrefs = dto?.preferredRoles && dto.preferredRoles.length > 0;
  const hasSingleRole = !hasPrefs && !!dto?.slotRole;
  return hasPrefs || hasSingleRole;
}

export async function autoConfirmCreator(
  tx: Tx,
  eventRow: EventRow,
  userId: number,
  inserted: SignupRow,
) {
  if (
    eventRow.creatorId !== userId ||
    inserted.confirmationStatus === 'confirmed'
  )
    return;
  await tx
    .update(schema.eventSignups)
    .set({ confirmationStatus: 'confirmed' })
    .where(eq(schema.eventSignups.id, inserted.id));
  inserted.confirmationStatus = 'confirmed';
}

export async function syncConfirmationStatus(tx: Tx, signup: SignupRow) {
  const [refreshed] = await tx
    .select({ confirmationStatus: schema.eventSignups.confirmationStatus })
    .from(schema.eventSignups)
    .where(eq(schema.eventSignups.id, signup.id))
    .limit(1);
  if (refreshed) signup.confirmationStatus = refreshed.confirmationStatus;
}

/**
 * Update characterId and confirmationStatus on an existing signup
 * when the DTO provides a different character than what's already stored.
 * Prevents silent discard of character selection on duplicate web signups (ROK-868).
 */
export async function updateCharacterIfNeeded(
  tx: Tx,
  existing: SignupRow,
  dto: CreateSignupDto | undefined,
): Promise<void> {
  if (!dto?.characterId || dto.characterId === existing.characterId) return;
  await tx
    .update(schema.eventSignups)
    .set({ characterId: dto.characterId, confirmationStatus: 'confirmed' })
    .where(eq(schema.eventSignups.id, existing.id));
  existing.characterId = dto.characterId;
  existing.confirmationStatus = 'confirmed';
}
