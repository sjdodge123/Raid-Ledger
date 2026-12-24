/**
 * ROK-2390 — the roster ping after a web reply landed. Both web routes (the
 * event panel's `events/:id/discussion/replies` and the hub Forum tab's
 * `guilds/:id/forum/:threadId/replies`) reach it through the ONE call in
 * `HubForumService.createReply`, so a reply never pings twice.
 */
import type { Logger } from '@nestjs/common';
import type {
  EventDiscussionReplyCreated,
  HubForumReply,
  RosterPingOutcome,
} from '@raid-ledger/contract';
import type { EventRosterPingService } from './roster-ping.service';
import { subjectLabel, type RosterPingSubject } from './roster-ping.subject';

/** The thread columns that say which subject (if any) a reply discusses. */
export interface PingThreadColumns {
  eventId: number | null;
  /** The scheduling poll of a poll thread. */
  matchId: number | null;
  eventDetachedAt: Date | null;
}

/** A just-posted web reply. */
export interface PostedReply {
  thread: PingThreadColumns;
  actorId: number;
  reply: HubForumReply;
  now: Date;
}

/** The event or poll an attached thread discusses; null for any other. */
export function rosterPingSubject(
  t: PingThreadColumns,
): RosterPingSubject | null {
  if (t.eventDetachedAt !== null) return null;
  if (t.eventId !== null) return { eventId: t.eventId };
  return t.matchId === null ? null : { matchId: t.matchId };
}

/** The ping's outcome, or null (no subject / no token / failure). Never throws. */
export async function pingAfterReply(
  pings: Pick<EventRosterPingService, 'request'>,
  logger: Pick<Logger, 'warn'>,
  posted: PostedReply,
): Promise<RosterPingOutcome | null> {
  const subject = rosterPingSubject(posted.thread);
  if (subject === null) return null;
  try {
    const name = posted.reply.author?.displayName ?? 'Someone';
    const author = { userId: posted.actorId, discordId: null, name };
    const body = posted.reply.body;
    return await pings.request({ ...subject, body, author }, posted.now);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    logger.warn(`Roster ping for ${subjectLabel(subject)} failed: ${why}`);
    return null;
  }
}

/** The reply, plus `rosterPing` only when there was an outcome. */
export function withRosterPing(
  reply: HubForumReply,
  outcome: RosterPingOutcome | null,
): EventDiscussionReplyCreated {
  return outcome ? { ...reply, rosterPing: outcome } : reply;
}
