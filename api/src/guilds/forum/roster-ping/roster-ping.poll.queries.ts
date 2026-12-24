/**
 * The poll side of the roster ping: the poll while it is still open, and
 * who a ping reaches. The audience is everyone in the poll (match members and
 * voters) plus, for a reschedule poll, the linked event's roster: they are
 * the people the new time is for, whether or not they were enrolled.
 */
import { and, eq, isNull } from 'drizzle-orm';
import * as schema from '../../../drizzle/schema';
import type { Db } from '../hub-forum.queries';
import { findPollForSync } from '../subject-discussion/poll-discussion.queries';
import {
  pollEndedAt,
  pollSubjectTitle,
} from '../subject-discussion/poll-discussion.sync';
import { listRosterPingRecipients } from './roster-ping.queries';
import type { RosterPingRow } from './roster-ping.recipients';

/** What the ping needs from an open poll. */
export interface RosterPingPoll {
  title: string;
  lineupId: number;
  /** The event this poll reschedules, if any. */
  linkedEventId: number | null;
}

/** The poll, or null when it is gone, private, not opened yet or ended. */
export async function findRosterPingPoll(
  db: Db,
  matchId: number,
  now: Date,
): Promise<RosterPingPoll | null> {
  const poll = await findPollForSync(db, matchId);
  if (!poll || poll.visibility === 'private') return null;
  if (poll.status !== 'scheduling' || pollEndedAt(poll, now)) return null;
  const { lineupId, linkedEventId } = poll;
  return { title: pollSubjectTitle(poll), lineupId, linkedEventId };
}

/** One poll participant as a roster row (polls have no tentative state). */
function participant(p: {
  userId: number;
  discordId: string | null;
}): RosterPingRow {
  return { status: 'signed_up', ...p };
}

async function listPollMembers(
  db: Db,
  matchId: number,
): Promise<RosterPingRow[]> {
  const mm = schema.communityLineupMatchMembers;
  const u = schema.users;
  const rows = await db
    .select({ userId: u.id, discordId: u.discordId })
    .from(mm)
    .innerJoin(u, eq(u.id, mm.userId))
    .where(and(eq(mm.matchId, matchId), isNull(u.deactivatedAt)));
  return rows.map(participant);
}

async function listPollVoters(
  db: Db,
  matchId: number,
): Promise<RosterPingRow[]> {
  const v = schema.communityLineupScheduleVotes;
  const s = schema.communityLineupScheduleSlots;
  const u = schema.users;
  const rows = await db
    .selectDistinct({ userId: u.id, discordId: u.discordId })
    .from(v)
    .innerJoin(s, eq(s.id, v.slotId))
    .innerJoin(u, eq(u.id, v.userId))
    .where(and(eq(s.matchId, matchId), isNull(u.deactivatedAt)));
  return rows.map(participant);
}

/** Everyone a poll's ping reaches; may repeat a person (targets dedupe). */
export async function listPollPingRecipients(
  db: Db,
  matchId: number,
  linkedEventId: number | null,
): Promise<RosterPingRow[]> {
  const members = await listPollMembers(db, matchId);
  const voters = await listPollVoters(db, matchId);
  const roster =
    linkedEventId === null
      ? []
      : await listRosterPingRecipients(db, linkedEventId);
  return [...members, ...voters, ...roster];
}
