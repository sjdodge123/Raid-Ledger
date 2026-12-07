/**
 * DB reads that assemble a scheduling poll card's render data (ROK-1549).
 *
 * Moved out of `SchedulingPollEmbedService` so the service stays under the
 * file cap once the sync path gained the deadline + cancel reason inputs.
 */
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import type {
  SchedulingPollEmbedData,
  SchedulingPollStatus,
} from '../../discord-bot/services/discord-embed-scheduling.types';
import {
  findScheduleSlots,
  findScheduleVotes,
} from './scheduling-query.helpers';
import { buildEmbedSlots, buildPollUrl } from './scheduling-poll-embed.helpers';
import { loadLinkedEvent } from './scheduling-poll-state.helpers';
import { resolveGameHubLinkSafe } from '../../discord-bot/channel-lifecycle/hub-link.resolver';
import { hubLinkPart } from '../../discord-bot/channel-lifecycle/embed-hub-link.helpers';
import type { HubLink } from '../../discord-bot/embeds/hub-link-button.helpers';

type Db = PostgresJsDatabase<typeof schema>;

const logger = new Logger('SchedulingPollEmbedData');

/** The parent lineup's lifecycle inputs. */
export interface LineupLifecycle {
  status: string | null;
  phaseDeadline: Date | null;
}

/** Inputs for {@link loadEmbedData}. */
export interface EmbedDataInput {
  matchId: number;
  lineupId: number;
  gameId: number;
  clientUrl: string;
  status?: SchedulingPollStatus;
  lockedInTime?: string | null;
  /** ROK-1549 AC3: ISO `community_lineups.phase_deadline`. */
  deadline?: string | null;
  /** ROK-1549 AC3: persisted `community_lineup_matches.cancellation_reason`. */
  cancelReason?: string | null;
  /** ROK-2418: the lock-in's linked event was cancelled afterwards. */
  linkedEventCancelled?: boolean;
}

/**
 * The parent lineup's lifecycle inputs (ROK-1545 review F2).
 *
 * @param db - Drizzle handle.
 * @param lineupId - The match's parent lineup.
 * @returns Its `status` + `phase_deadline`, or undefined when it is gone.
 */
export async function loadLineupLifecycle(
  db: Db,
  lineupId: number,
): Promise<LineupLifecycle | undefined> {
  const [lineup] = await db
    .select({
      status: schema.communityLineups.status,
      phaseDeadline: schema.communityLineups.phaseDeadline,
    })
    .from(schema.communityLineups)
    .where(eq(schema.communityLineups.id, lineupId))
    .limit(1);
  return lineup;
}

/** What the card needs from a lock-in's linked event. */
export interface LockedInEvent {
  lockedInTime: string | null;
  /** ROK-2418: the linked event was cancelled after the lock-in. */
  linkedEventCancelled: boolean;
}

/**
 * ISO start time of the event a lock-in produced (ROK-1461 review
 * follow-up), plus (ROK-2418) whether that event was cancelled. Lock-in may
 * select a slot that is NOT the top-voted one, so the linked event's start
 * is the only trustworthy "locked in at" value. Reads the row through the
 * page's own `loadLinkedEvent`, so the card and the page cannot disagree.
 *
 * @param db - Drizzle handle.
 * @param linkedEventId - The match's linked event, when it has one.
 * @param status - The poll status the embed is about to render.
 * @returns Nothing to announce (null / false) unless locked in and linked.
 */
export async function loadLockedInEvent(
  db: Db,
  linkedEventId: number | null,
  status: SchedulingPollStatus,
): Promise<LockedInEvent> {
  if (status !== 'locked_in' || !linkedEventId) {
    return { lockedInTime: null, linkedEventCancelled: false };
  }
  const event = await loadLinkedEvent(db, linkedEventId);
  return {
    lockedInTime: event?.startTime
      ? new Date(event.startTime).toISOString()
      : null,
    linkedEventCancelled: event?.cancelledAt != null,
  };
}

/**
 * ROK-1896: the hub a poll is explicitly tied to (`community_lineups.guild_id`).
 *
 * @param db - Drizzle handle.
 * @param lineupId - The match's parent lineup.
 * @returns The tied hub id, or null when untagged or the lineup is gone.
 */
export async function loadLineupHubId(
  db: Db,
  lineupId: number,
): Promise<number | null> {
  const [lineup] = await db
    .select({ guildId: schema.communityLineups.guildId })
    .from(schema.communityLineups)
    .where(eq(schema.communityLineups.id, lineupId))
    .limit(1);
  return lineup?.guildId ?? null;
}

/**
 * ROK-1872: the poll's hub link, best-effort (logs + null on failure).
 * ROK-1896: the lineup's explicit hub tie wins over the game-derived hub
 * (and carries the hub's name); a hidden / archived tie falls back to it.
 */
async function loadPollHubLink(
  db: Db,
  input: EmbedDataInput,
): Promise<HubLink | null> {
  const { gameId, clientUrl } = input;
  const taggedGuildId = await loadLineupHubId(db, input.lineupId).catch(
    (err: unknown) => {
      logger.warn(
        `Hub tie lookup failed for lineup ${input.lineupId}: ${String(err)}`,
      );
      return null;
    },
  );
  return resolveGameHubLinkSafe(
    db,
    { gameId, taggedGuildId, clientUrl },
    logger,
  );
}

/**
 * Build the card's render data from current DB state.
 *
 * @param db - Drizzle handle.
 * @param input - Match identity, client origin and lifecycle inputs.
 * @returns The embed data, or null when the game row is gone.
 */
export async function loadEmbedData(
  db: Db,
  input: EmbedDataInput,
): Promise<SchedulingPollEmbedData | null> {
  const [game] = await db
    .select({ name: schema.games.name, coverUrl: schema.games.coverUrl })
    .from(schema.games)
    .where(eq(schema.games.id, input.gameId))
    .limit(1);
  if (!game) return null;
  const slots = await findScheduleSlots(db, input.matchId);
  const hub = await loadPollHubLink(db, input);
  const slotIds = slots.map((s) => s.id);
  const votes = await findScheduleVotes(db, slotIds);
  return {
    matchId: input.matchId,
    lineupId: input.lineupId,
    gameId: input.gameId,
    status: input.status ?? 'open',
    lockedInTime: input.lockedInTime ?? null,
    deadline: input.deadline ?? null,
    cancelReason: input.cancelReason ?? null,
    linkedEventCancelled: input.linkedEventCancelled ?? false,
    gameName: game.name,
    gameCoverUrl: game.coverUrl,
    pollUrl: buildPollUrl(input.clientUrl, input.lineupId, input.matchId),
    slots: buildEmbedSlots(slots, votes),
    uniqueVoterCount: new Set(votes.map((v) => v.userId)).size,
    ...hubLinkPart(hub),
  };
}
