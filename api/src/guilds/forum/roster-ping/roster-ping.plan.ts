/**
 * The subject-specific half of a roster ping: is it open, who may ping, who
 * is reached, and what the bell says. `EventRosterPingService` runs the shared
 * half (cooldown, bells, Discord hand-off) the same way for both subjects.
 */
import type { Db } from '../hub-forum.queries';
import {
  bellMessage,
  eventDiscussionPath,
  pollBellMessage,
  pollPagePath,
} from './roster-ping.copy';
import {
  findRosterPingPoll,
  listPollPingRecipients,
} from './roster-ping.poll.queries';
import {
  findRosterPingEvent,
  isRosterSignupByDiscord,
  isRosterSignupByUser,
  listRosterPingRecipients,
  type RosterPingEvent,
} from './roster-ping.queries';
import {
  isAuthor,
  type RosterPingAuthor,
  type RosterPingRow,
} from './roster-ping.recipients';
import type { RosterPingSubject } from './roster-ping.subject';

const DAY_MS = 24 * 60 * 60 * 1000;
/** An event's bell outlives the event by a day. */
const BELL_GRACE_MS = DAY_MS;
/** A poll has no end of its own (a reschedule poll never expires). */
const POLL_BELL_TTL_MS = 7 * DAY_MS;

/** The bell, minus its recipients. */
export interface RosterPingBell {
  message: (excerpt: string) => string;
  payload: Record<string, unknown>;
  expiresAt: Date;
}

/** An open subject, ready to ping. */
export interface RosterPingPlan {
  /** The roster, or null when the author may not ping it. */
  rosterFor: (author: RosterPingAuthor) => Promise<RosterPingRow[] | null>;
  bell: RosterPingBell;
}

/** Not cancelled and not yet over — the thread is read-only otherwise. */
function isOpen(event: RosterPingEvent, now: Date): boolean {
  return event.cancelledAt === null && event.end.getTime() > now.getTime();
}

/** Ruling OQ-1: a `signed_up` / `tentative` signup on every surface. */
async function isSignedUp(
  db: Db,
  eventId: number,
  { userId, discordId }: RosterPingAuthor,
): Promise<boolean> {
  if (userId !== null && (await isRosterSignupByUser(db, eventId, userId))) {
    return true;
  }
  if (discordId === null) return false;
  return isRosterSignupByDiscord(db, eventId, discordId);
}

async function planEventPing(
  db: Db,
  eventId: number,
  now: Date,
): Promise<RosterPingPlan | null> {
  const event = await findRosterPingEvent(db, eventId);
  if (event === null || !isOpen(event, now)) return null;
  return {
    rosterFor: async (author) =>
      (await isSignedUp(db, eventId, author))
        ? listRosterPingRecipients(db, eventId)
        : null,
    bell: {
      message: (excerpt) => bellMessage(event.title, excerpt),
      payload: {
        link: eventDiscussionPath(eventId),
        rosterPingEventId: eventId,
      },
      expiresAt: new Date(event.end.getTime() + BELL_GRACE_MS),
    },
  };
}

/** A poll's audience may ping it: one rule for who pings and who is pinged. */
async function planPollPing(
  db: Db,
  matchId: number,
  now: Date,
): Promise<RosterPingPlan | null> {
  const poll = await findRosterPingPoll(db, matchId, now);
  if (poll === null) return null;
  return {
    rosterFor: async (author) => {
      const rows = await listPollPingRecipients(
        db,
        matchId,
        poll.linkedEventId,
      );
      return rows.some((row) => isAuthor(row, author)) ? rows : null;
    },
    bell: {
      message: (excerpt) => pollBellMessage(poll.title, excerpt),
      payload: {
        link: pollPagePath(poll.lineupId, matchId),
        rosterPingMatchId: matchId,
      },
      expiresAt: new Date(now.getTime() + POLL_BELL_TTL_MS),
    },
  };
}

/** The plan for a subject; null when it is gone or closed. */
export function planRosterPing(
  db: Db,
  subject: RosterPingSubject,
  now: Date,
): Promise<RosterPingPlan | null> {
  if ('eventId' in subject) return planEventPing(db, subject.eventId, now);
  return planPollPing(db, subject.matchId, now);
}
