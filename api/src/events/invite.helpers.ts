import {
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { eq, and } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../drizzle/schema';
import { EXTENSION_POINTS } from '../plugins/plugin-host/extension-points';
import type { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';
import type { InviteCodeResolveResponseDto } from '@raid-ledger/contract';
import type { ClaimRole } from './invite-share.helpers';

type SlotRow = typeof schema.pugSlots.$inferSelect;
type EventRow = typeof schema.events.$inferSelect;
/** The one registry call the invite resolve makes (ROK-2333). */
export type InviteAdapterLookup = Pick<PluginRegistryService, 'getAdapter'>;

/**
 * Build the DM sent after an invite is claimed (ROK-1627).
 *
 * `clientUrl` is null when no client URL is configured; the link line is
 * omitted in that case, because a localhost link is wrong for every
 * recipient of the DM.
 */
export function buildPostClaimDm(
  eventTitle: string,
  eventId: number,
  clientUrl: string | null,
): string {
  const lines = [`You have joined **${eventTitle}**!`];
  if (clientUrl) lines.push(`View the event: ${clientUrl}/events/${eventId}`);
  return lines.join('\n');
}

export async function findSlotByCode(
  db: PostgresJsDatabase<typeof schema>,
  code: string,
): Promise<SlotRow | null> {
  const [slot] = await db
    .select()
    .from(schema.pugSlots)
    .where(eq(schema.pugSlots.inviteCode, code))
    .limit(1);
  return slot ?? null;
}

export async function findEventForSlot(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<EventRow | null> {
  const [event] = await db
    .select()
    .from(schema.events)
    .where(eq(schema.events.id, eventId))
    .limit(1);
  return event ?? null;
}

export function validateSlotNotClaimed(slot: SlotRow): string | null {
  if (slot.status === 'accepted' || slot.status === 'claimed') {
    return 'This invite has already been claimed';
  }
  return null;
}

export function validateEventAvailable(event: EventRow | null): string | null {
  if (!event) return 'Event not found';
  if (event.cancelledAt) return 'This event has been cancelled';
  if (event.duration[1] < new Date()) return 'This event has already ended';
  return null;
}

async function findGameRow(
  db: PostgresJsDatabase<typeof schema>,
  gameId: number,
) {
  const [row] = await db
    .select({
      id: schema.games.id,
      name: schema.games.name,
      coverUrl: schema.games.coverUrl,
      hasRoles: schema.games.hasRoles,
      slug: schema.games.slug,
    })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .limit(1);
  return row ?? null;
}

/**
 * The invite page's game block. ROK-2333: whether the invitee is offered a
 * character import is decided by a live CHARACTER_SYNC adapter for the slug,
 * so an inactive plugin's game falls through to the manual role picker. The
 * contract field keeps its historical `isBlizzardGame` name.
 */
export async function resolveGameInfo(
  db: PostgresJsDatabase<typeof schema>,
  registry: InviteAdapterLookup,
  event: Pick<EventRow, 'gameId'>,
  slotCreatedBy: number,
) {
  if (!event.gameId) return null;
  const gameRow = await findGameRow(db, event.gameId);
  if (!gameRow) return null;
  const isBlizzardGame =
    registry.getAdapter(EXTENSION_POINTS.CHARACTER_SYNC, gameRow.slug) !==
    undefined;
  const hints = isBlizzardGame
    ? await resolveCharacterImportHints(db, event.gameId, slotCreatedBy)
    : { inviterRealm: null, gameVariant: null };
  return {
    name: gameRow.name,
    coverUrl: gameRow.coverUrl,
    hasRoles: gameRow.hasRoles,
    gameId: gameRow.id,
    isBlizzardGame,
    ...hints,
  };
}

/** The inviter's realm and the game's namespace prefix, for the import form. */
async function resolveCharacterImportHints(
  db: PostgresJsDatabase<typeof schema>,
  gameId: number,
  createdBy: number,
) {
  const [inviterChar] = await db
    .select({ realm: schema.characters.realm })
    .from(schema.characters)
    .where(
      and(
        eq(schema.characters.userId, createdBy),
        eq(schema.characters.gameId, gameId),
      ),
    )
    .limit(1);
  const [gameRow] = await db
    .select({ apiNamespacePrefix: schema.games.apiNamespacePrefix })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .limit(1);
  return {
    inviterRealm: inviterChar?.realm ?? null,
    gameVariant: gameRow?.apiNamespacePrefix ?? null,
  };
}

export async function findSlotOrThrow(
  db: PostgresJsDatabase<typeof schema>,
  code: string,
): Promise<SlotRow> {
  const slot = await findSlotByCode(db, code);
  if (!slot) throw new NotFoundException('Invite not found');
  assertSlotClaimable(slot);
  return slot;
}

/** Throw the user-facing reason when a slot-backed invite is spent. */
export function assertSlotClaimable(slot: SlotRow): void {
  if (slot.status === 'accepted' || slot.status === 'claimed') {
    throw new ConflictException('This invite has already been claimed');
  }
}

/**
 * ROK-1825: a slot created for a named Discord user is that user's alone —
 * a code read off the roster must not let anyone else take the reservation.
 * A username-only slot (id unresolved: guild lookup pending or the player is
 * not in the guild) is deliberately NOT bound — that is the relay flow where
 * the creator hands the code over, and users.username is not a reliable
 * Discord handle (local accounts, renames), so the code is the credential.
 */
export function assertClaimerIsInvitee(
  slot: Pick<SlotRow, 'discordUserId'>,
  claimerDiscordId: string | null,
): void {
  if (slot.discordUserId && slot.discordUserId !== claimerDiscordId) {
    throw new ForbiddenException('This invite is reserved for another player');
  }
}

export async function findClaimEventOrThrow(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
): Promise<EventRow> {
  const event = await findEventForSlot(db, eventId);
  if (!event || event.cancelledAt) {
    throw new BadRequestException('Event is not available');
  }
  if (event.duration[1] < new Date()) {
    throw new BadRequestException('This event has already ended');
  }
  return event;
}

export async function checkNotAlreadySignedUp(
  db: PostgresJsDatabase<typeof schema>,
  eventId: number,
  userId: number,
  slotId: string,
): Promise<void> {
  const [existingSignup] = await db
    .select({ id: schema.eventSignups.id })
    .from(schema.eventSignups)
    .where(
      and(
        eq(schema.eventSignups.eventId, eventId),
        eq(schema.eventSignups.userId, userId),
      ),
    )
    .limit(1);
  if (existingSignup) {
    await db.delete(schema.pugSlots).where(eq(schema.pugSlots.id, slotId));
    throw new ConflictException('You are already signed up for this event');
  }
}

/** What the resolve body reads besides the slot and event (ROK-2422). */
export interface ResolveResponseDeps {
  db: PostgresJsDatabase<typeof schema>;
  registry: InviteAdapterLookup;
  communityName: () => Promise<string | null>;
}

/** The invite's game block; the plugin registry decides the import offer. */
function resolveGame(
  deps: ResolveResponseDeps,
  event: typeof schema.events.$inferSelect,
  createdBy: number,
) {
  return resolveGameInfo(deps.db, deps.registry, event, createdBy);
}

/** The invite landing page's resolve body (moved from InviteService, ROK-2422). */
export async function buildResolveResponse(
  deps: ResolveResponseDeps,
  slot: Awaited<ReturnType<typeof findSlotByCode>>,
  event: typeof schema.events.$inferSelect,
): Promise<InviteCodeResolveResponseDto> {
  const game = await resolveGame(
    deps,
    event,
    slot?.createdBy ?? event.creatorId,
  );
  const communityName = await deps.communityName();
  return {
    valid: true,
    event: {
      id: event.id,
      title: event.title,
      startTime: event.duration[0].toISOString(),
      endTime: event.duration[1].toISOString(),
      game,
    },
    slot: slot
      ? {
          id: slot.id,
          role: slot.role as ClaimRole,
          status: slot.status as 'pending' | 'invited' | 'accepted' | 'claimed',
        }
      : undefined,
    communityName: communityName ?? undefined,
  };
}
