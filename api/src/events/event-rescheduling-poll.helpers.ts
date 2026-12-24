/**
 * ROK-2465 — an event's OPEN reschedule poll, for the event detail response.
 *
 * `events.rescheduling_poll_id` can outlive its poll (expired or archived
 * before the flag was cleared), so the id alone never becomes a link: the poll
 * must pass `votableStandalonePollSql`, the same test the open-poll list uses.
 */
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type {
  EventReschedulingPollDto,
  EventResponseDto,
} from '@raid-ledger/contract';
import * as schema from '../drizzle/schema';
import { votableStandalonePollSql } from '../lineups/standalone-poll/standalone-poll-votable.helpers';

type Db = PostgresJsDatabase<typeof schema>;

// The aliases `votableStandalonePollSql` expects.
const m = alias(schema.communityLineupMatches, 'm');
const l = alias(schema.communityLineups, 'l');

/**
 * The poll behind `matchId` while it still takes votes, else null. `closesAt`
 * is the lineup's `phase_deadline` — the moment voting stops, and what the
 * scheduled `archived` transition is timed from.
 */
export async function findOpenReschedulingPoll(
  db: Db,
  matchId: number,
): Promise<EventReschedulingPollDto | null> {
  const [row] = await db
    .select({ matchId: m.id, lineupId: l.id, closesAt: l.phaseDeadline })
    .from(m)
    .innerJoin(l, eq(l.id, m.lineupId))
    .where(and(eq(m.id, matchId), votableStandalonePollSql()))
    .limit(1);
  if (!row) return null;
  return { ...row, closesAt: row.closesAt?.toISOString() ?? null };
}

/**
 * Adds `reschedulingPoll` to a single-event response. An event with no
 * `reschedulingPollId` is returned as is, without a query; a cancelled event
 * never links to a poll.
 */
export async function withReschedulingPoll(
  db: Db,
  event: EventResponseDto,
): Promise<EventResponseDto> {
  const matchId = event.reschedulingPollId ?? null;
  if (matchId === null) return event;
  const reschedulingPoll = event.cancelledAt
    ? null
    : await findOpenReschedulingPoll(db, matchId);
  return { ...event, reschedulingPoll };
}
