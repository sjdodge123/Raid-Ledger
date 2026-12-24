/**
 * What a cancelled RESCHEDULE poll leaves behind, and how it is cleaned up.
 *
 * A reschedule poll is a standalone poll linked to an event: its match carries
 * `linked_event_id`, the event carries `rescheduling_poll_id`, and while that
 * column is set the event is hidden from every list and refuses sign-ups.
 * Cancelling the poll used to archive only the MATCH, so the event stayed
 * hidden until the carrier lineup's archive job ran at its deadline (two
 * weeks by default). These helpers archive the carrier lineup and release the
 * event in the same step as the cancel.
 *
 * A regular lineup match is never touched: only a standalone carrier is
 * archived, and only a link that still names this match is cleared.
 */
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import { standaloneLineupFlag } from '../standalone-poll/standalone-lineup-flag.helpers';
import { clearReschedulingPollId } from '../standalone-poll/standalone-poll-query.helpers';

type Db = PostgresJsDatabase<typeof schema>;

/** The match fields a poll close needs. */
export interface ClosablePoll {
  id: number;
  lineupId: number;
  gameId: number;
  linkedEventId: number | null;
}

/** What {@link releaseCancelledReschedulePoll} changed. */
export interface PollRelease {
  /** The standalone carrier lineup this call archived, or null. */
  archivedLineupId: number | null;
  /** The event whose reschedule link this call cleared, or null. */
  releasedEventId: number | null;
  /** True when that event is itself cancelled (nothing to put back). */
  eventCancelled: boolean;
}

const NOTHING_RELEASED: PollRelease = {
  archivedLineupId: null,
  releasedEventId: null,
  eventCancelled: false,
};

/**
 * The polls still open on an event: the match is `scheduling` / `suggested`
 * AND its lineup is not archived. The lineup check matters — a poll that
 * EXPIRED has its lineup archived by the phase job while the match row stays
 * `scheduling`, and that poll already ended; it must not be closed (or its
 * voters told) a second time.
 */
export async function findOpenPollsForEvent(
  db: Db,
  eventId: number,
): Promise<ClosablePoll[]> {
  const m = schema.communityLineupMatches;
  return db
    .select({
      id: m.id,
      lineupId: m.lineupId,
      gameId: m.gameId,
      linkedEventId: m.linkedEventId,
    })
    .from(m)
    .innerJoin(
      schema.communityLineups,
      eq(schema.communityLineups.id, m.lineupId),
    )
    .where(
      and(
        eq(m.linkedEventId, eventId),
        inArray(m.status, ['scheduling', 'suggested']),
        ne(schema.communityLineups.status, 'archived'),
      ),
    );
}

/** Is this an ARCHIVED match on a standalone carrier, and is its event dead? */
async function readReleaseState(db: Db, matchId: number) {
  const m = schema.communityLineupMatches;
  const [row] = await db
    .select({
      status: m.status,
      standalone: standaloneLineupFlag(),
      eventCancelled: sql<boolean>`${schema.events.cancelledAt} IS NOT NULL`,
    })
    .from(m)
    .innerJoin(
      schema.communityLineups,
      eq(schema.communityLineups.id, m.lineupId),
    )
    .leftJoin(schema.events, eq(schema.events.id, m.linkedEventId))
    .where(eq(m.id, matchId));
  return row ?? null;
}

/**
 * After a reschedule poll was cancelled: archive its standalone carrier lineup
 * and clear the event's `rescheduling_poll_id` — in one transaction.
 *
 * Gated on the match being `archived`, so a cancel that lost its race to a
 * lock-in (match `scheduled`) releases nothing here; the lock-in owns that.
 * Both writes are conditional, so a repeat call changes nothing and reports
 * nothing.
 */
export async function releaseCancelledReschedulePoll(
  db: Db,
  match: Pick<ClosablePoll, 'id' | 'lineupId' | 'linkedEventId'>,
): Promise<PollRelease> {
  const eventId = match.linkedEventId;
  if (eventId === null) return NOTHING_RELEASED;
  return db.transaction(async (tx) => {
    const state = await readReleaseState(tx, match.id);
    if (state?.status !== 'archived' || !state.standalone) {
      return NOTHING_RELEASED;
    }
    const archived = await tx
      .update(schema.communityLineups)
      .set({ status: 'archived' })
      .where(
        and(
          eq(schema.communityLineups.id, match.lineupId),
          ne(schema.communityLineups.status, 'archived'),
        ),
      )
      .returning({ id: schema.communityLineups.id });
    const released = await clearReschedulingPollId(tx, eventId, match.id);
    return {
      archivedLineupId: archived[0]?.id ?? null,
      releasedEventId: released ? eventId : null,
      eventCancelled: state.eventCancelled,
    };
  });
}
