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

/** The thread columns that say which event (if any) a reply discusses. */
export interface PingThreadColumns {
  eventId: number | null;
  eventDetachedAt: Date | null;
}

/** A just-posted web reply. */
export interface PostedReply {
  thread: PingThreadColumns;
  actorId: number;
  reply: HubForumReply;
  now: Date;
}

/** The event an attached thread discusses; null when plain or detached. */
export function rosterPingEventId(t: PingThreadColumns): number | null {
  return t.eventDetachedAt === null ? t.eventId : null;
}

/** The ping's outcome, or null (no event / no token / failure). Never throws. */
export async function pingAfterReply(
  pings: Pick<EventRosterPingService, 'request'>,
  logger: Pick<Logger, 'warn'>,
  posted: PostedReply,
): Promise<RosterPingOutcome | null> {
  const eventId = rosterPingEventId(posted.thread);
  if (eventId === null) return null;
  try {
    const name = posted.reply.author?.displayName ?? 'Someone';
    const author = { userId: posted.actorId, discordId: null, name };
    const body = posted.reply.body;
    return await pings.request({ eventId, body, author }, posted.now);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    logger.warn(`Roster ping for event ${eventId} failed: ${why}`);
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
