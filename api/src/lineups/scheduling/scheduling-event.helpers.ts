/**
 * Event creation helpers for scheduling service (ROK-1031 refactor).
 * Extracted from scheduling.service.ts to stay within the 300-line limit.
 */
import { eq } from 'drizzle-orm';
import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import type { CreateEventDto } from '@raid-ledger/contract';
import * as schema from '../../drizzle/schema';
import {
  findScheduleSlots,
  findScheduleVotes,
  findVoteBySlotAndUser,
} from './scheduling-query.helpers';
import { resolvePlayerCap } from '../lineups-match-response.helpers';
import {
  claimMatchForLockIn,
  linkClaimedMatch,
  releaseMatchClaim,
  type LockInClaim,
} from './scheduling-lockin-claim.helpers';
import { autoSignupSlotVoters } from './scheduling-auto-signup.helpers';
import { fireAutoHeartForVoters } from './scheduling-auto-heart.helpers';
import { yesVotesOnly } from './scheduling-stance.helpers';
import { fireEventCreated } from '../lineups-notify-hooks.helpers';
import { emitPollLockedIn } from '../lineup-lifecycle-emit.helpers';
import type { EventsService } from '../../events/events.service';
import type { SignupsService } from '../../events/signups.service';
import type { LineupNotificationService } from '../lineup-notification.service';
import { withDefaultRosterSlots } from '../../events/event-roster-slots.helpers';
import type { LfgGroupingRegistry } from '../../lfg/lfg-grouping.helpers';
import {
  lfgPollVoterCarryover,
  withLfgPollPatch,
} from './scheduling-event-lfg.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Assert the user has voted on at least one slot of the match before they may
 * create an event from it (ROK-1031). Extracted from the service to keep it
 * within the 300-line ESLint cap (ROK-1219).
 */
export async function assertUserHasVoted(
  db: Db,
  matchId: number,
  userId: number,
): Promise<void> {
  const slots = await findScheduleSlots(db, matchId);
  for (const slot of slots) {
    const votes = await findVoteBySlotAndUser(db, slot.id, userId);
    if (votes.length > 0) return;
  }
  throw new ForbiddenException(
    'You must vote on a slot before creating an event',
  );
}

const EVENT_DURATION_MS = 2 * 60 * 60 * 1000;
const FOUR_WEEKS_MS = 4 * 7 * 24 * 60 * 60 * 1000;

/** Look up a schedule slot by ID or throw. */
export async function findSlotOrThrow(db: Db, slotId: number) {
  const [slot] = await db
    .select()
    .from(schema.communityLineupScheduleSlots)
    .where(eq(schema.communityLineupScheduleSlots.id, slotId))
    .limit(1);
  if (!slot) throw new NotFoundException('Slot not found');
  return slot;
}

/** Resolve game name, cover URL, and player cap from a game ID. */
export async function resolveGameInfo(db: Db, gameId: number) {
  const [game] = await db
    .select({
      name: schema.games.name,
      coverUrl: schema.games.coverUrl,
      // ROK-1411: both feed resolvePlayerCap (ROK-1397 precedence).
      playerCount: schema.games.playerCount,
      cooptimusOnlineMax: schema.games.cooptimusOnlineMax,
    })
    .from(schema.games)
    .where(eq(schema.games.id, gameId))
    .limit(1);
  return {
    gameName: game?.name ?? 'Game Night',
    gameCoverUrl: game?.coverUrl ?? null,
    playerCap: resolvePlayerCap(
      game?.cooptimusOnlineMax ?? null,
      game?.playerCount?.max ?? null,
    ),
  };
}

/**
 * Build a CreateEventDto from scheduling slot data.
 *
 * ROK-1606: the lock-in event gets the `/events/new` form's default player
 * slots (`withDefaultRosterSlots`). Without them `SignupsService.signup` finds
 * no player slot and every auto-signed-up voter stays off the roster.
 *
 * Review fix (P3): `resolveGameInfo` already resolved the game's player cap,
 * so a 4-player co-op locks in as a 4-slot event instead of a 10-slot one.
 *
 * @param playerCap - `resolveGameInfo(...).playerCap`, or null when unknown.
 */
export function buildCreateEventDto(
  title: string,
  gameId: number,
  proposedTime: Date | string,
  recurring: boolean,
  playerCap: number | null = null,
): CreateEventDto {
  const startTime = new Date(proposedTime);
  const endTime = new Date(startTime.getTime() + EVENT_DURATION_MS);
  const base = {
    title,
    gameId,
    startTime: startTime.toISOString(),
    endTime: endTime.toISOString(),
  };
  if (!recurring) return withDefaultRosterSlots(base, playerCap);
  const until = new Date(startTime.getTime() + FOUR_WEEKS_MS);
  return withDefaultRosterSlots(
    {
      ...base,
      recurrence: { frequency: 'weekly' as const, until: until.toISOString() },
    },
    playerCap,
  );
}

/** Everything `createLockedInEvent` reaches outside the database. */
export interface LockInEventDeps {
  db: Db;
  eventsService: Pick<EventsService, 'create' | 'delete'>;
  signupsService: Pick<SignupsService, 'signup'>;
  lineupNotifications: LineupNotificationService;
  pollEmbed: { fireUpdateEmbed: (matchId: number) => void };
  logger: Logger;
  /** ROK-2272 S6: lifecycle bus for `POLL_LOCKED_IN`. */
  events?: EventEmitter2 | undefined;
  /** ROK-2372: plugin registry for the LFG-born poll patch; absent → none. */
  lfgGrouping?: LfgGroupingRegistry | undefined;
}

/** Create the event; on a throw, release the claim before re-throwing. */
async function createOrRelease(
  deps: LockInEventDeps,
  matchId: number,
  userId: number,
  dto: CreateEventDto,
  claim: LockInClaim,
): Promise<{ id: number; allEventIds?: number[] }> {
  try {
    // ROK-1893 P3 (D16): carry the poll provenance so `inheritPollHub` tags
    // the event with the poll's hub (creator-membership rule included).
    return await deps.eventsService.create(userId, {
      ...dto,
      schedulingMatchId: matchId,
    });
  } catch (err: unknown) {
    await releaseMatchClaim(deps.db, matchId, claim, deps.logger);
    throw err;
  }
}

/**
 * Delete every instance this lock-in created (a recurring lock-in makes ~5).
 * A failed delete is logged and skipped so the caller still gets its 409.
 */
async function discardEvents(
  deps: LockInEventDeps,
  eventIds: number[],
  userId: number,
): Promise<void> {
  for (const id of eventIds) {
    try {
      await deps.eventsService.delete(id, userId, false);
    } catch (err: unknown) {
      deps.logger.error(
        `Lost lock-in: event ${id} not deleted: ${String(err)}`,
      );
    }
  }
}

/**
 * Claim the match, create its event and link it (ROK-2024 follow-up F2).
 *
 * The claim commits BEFORE the create (see `scheduling-lockin-claim.helpers`),
 * so no pooled connection is held while `EventsService.create` takes its own.
 * A concurrent lock-in — expired or open path — 409s before creating anything.
 * A cancel needs `scheduling`/`suggested`, so a cancel during the claim window
 * archives nothing and still returns success, and the poll locks in anyway
 * (the same "lock-in finished first" ordering as a cancel that arrives after
 * it). Only lock-in recovery (ROK-2033: the stale-claim cron or an admin
 * reopen) can move the claimed row before the link write; the link then fails
 * its token and the lost-link branch below deletes every instance this call
 * made (their DELETED listeners remove any Discord post) before the 409.
 * If the link write itself throws, the instances are deleted the same way and
 * the claim is released before the error is rethrown.
 *
 * @returns The linked event's id.
 */
async function claimAndCreateEvent(
  deps: LockInEventDeps,
  matchId: number,
  userId: number,
  dto: CreateEventDto,
): Promise<number> {
  const claim = await claimMatchForLockIn(deps.db, matchId);
  const event = await createOrRelease(deps, matchId, userId, dto, claim);
  const eventIds = event.allEventIds ?? [event.id];
  let linked: boolean;
  try {
    linked = await linkClaimedMatch(
      deps.db,
      matchId,
      event.id,
      claim.claimedAt,
    );
  } catch (err: unknown) {
    await discardEvents(deps, eventIds, userId);
    await releaseMatchClaim(deps.db, matchId, claim, deps.logger);
    throw err;
  }
  if (linked) return event.id;
  await discardEvents(deps, eventIds, userId);
  throw new ConflictException('This poll has already been locked in');
}

/**
 * Create the locked-in event, link it to the match, sign up exactly this
 * slot's voters (and roster them — ROK-1606), then announce.
 *
 * Lives here rather than in `SchedulingService` for the 300-line file cap
 * (ROK-1610); the sequence is unchanged.
 *
 * @param deps - Database plus the four services the lock-in touches.
 * @param match - The match being locked in.
 * @param slot - The slot whose time and voters the event takes.
 * @param userId - The locking-in caller, who becomes the event creator.
 * @param recurring - Whether to build a weekly recurrence.
 * @returns The new event's id.
 */
export async function createLockedInEvent(
  deps: LockInEventDeps,
  match: { id: number; gameId: number },
  slot: { id: number; proposedTime: Date },
  userId: number,
  recurring: boolean,
): Promise<number> {
  const { db, logger } = deps;
  const matchId = match.id;
  const { gameName, playerCap } = await resolveGameInfo(db, match.gameId);
  const dto = await withLfgPollPatch(
    deps,
    matchId,
    buildCreateEventDto(
      gameName,
      match.gameId,
      slot.proposedTime,
      recurring,
      playerCap,
    ),
  );
  const eventId = await claimAndCreateEvent(deps, matchId, userId, dto);
  // ROK-2272 S6: the claim + link committed (claimAndCreateEvent threw
  // otherwise) — the match is `scheduled` now.
  emitPollLockedIn(deps.events, { matchId, eventId });
  // ROK-1617: YES voters only. A member who answered "that time does not work"
  // must not be rostered onto — or auto-hearted for — exactly that time.
  const voters = yesVotesOnly(await findScheduleVotes(db, [slot.id]));
  // ROK-1606: nobody is pre-signed-up on this path, so no voter is skipped —
  // the organiser who locked the time in is a voter like any other and needs
  // the signup (and the roster slot) too. An organiser who did NOT vote for
  // this slot is absent from `voters` and stays off the event (ROK-1610).
  await autoSignupSlotVoters({
    eventId,
    creatorId: null,
    voters,
    signupsService: deps.signupsService,
    // ROK-2372 (D9): an LFG-born poll's voters keep their hand's roles.
    carryover: await lfgPollVoterCarryover(deps, matchId, voters),
  });
  fireAutoHeartForVoters(db, match.gameId, voters, logger);
  // ROK-1461: the match is locked in now — re-render the poll embed so it
  // stops advertising itself as open.
  deps.pollEmbed.fireUpdateEmbed(matchId);
  fireEventCreated(
    deps.lineupNotifications,
    logger,
    db,
    matchId,
    slot.proposedTime,
    eventId,
  );
  return eventId;
}
