/**
 * ROK-2390 §5 — every user-facing string of the roster ping (pure).
 */
import { escapeMarkdown } from 'discord.js';
import { ROSTER_PING_COOLDOWN_SECONDS } from './roster-ping.cooldown';

/** Discord reply when nobody but the author is signed up. */
export const NOBODY_TEXT = 'Nobody else is signed up yet.';

/** The same, in a poll's post. */
export const POLL_NOBODY_TEXT = 'Nobody else is in this poll yet.';

/** The opening words of the Discord roster mention. */
export function pingPrefix(author: string): string {
  return `📣 **${escapeMarkdown(author)}** pinged the roster:`;
}

/** Discord reply to an `@event` inside the cooldown window. */
export function cooldownReply(retryInSec: number): string {
  const windowMin = ROSTER_PING_COOLDOWN_SECONDS / 60;
  const waitMin = Math.max(1, Math.ceil(retryInSec / 60));
  const agoMin = Math.max(1, windowMin - waitMin);
  return `⏳ The roster was pinged ${agoMin} min ago. You can ping again in ${waitMin} min.`;
}

/** The bell title. */
export function bellTitle(author: string): string {
  return `${author} pinged the roster`;
}

/** The bell message; an empty excerpt points at the discussion instead. */
export function bellMessage(eventTitle: string, excerpt: string): string {
  if (excerpt === '') return `${eventTitle}: check the event discussion`;
  return `${eventTitle}: "${excerpt}"`;
}

/** The poll form of {@link bellMessage}. */
export function pollBellMessage(pollTitle: string, excerpt: string): string {
  if (excerpt === '') return `${pollTitle}: check the poll discussion`;
  return `${pollTitle}: "${excerpt}"`;
}

/** The scheduling-poll page (its Discussion card is on the page). */
export function pollPagePath(lineupId: number, matchId: number): string {
  return `/community-lineup/${lineupId}/schedule/${matchId}`;
}

/**
 * The event page with its discussion open — mirrors the web's
 * `eventDiscussionLink` (`web/src/pages/event-detail/event-discussion-link.ts`,
 * `DISCUSSION_PARAM = 'discussion'`).
 */
export function eventDiscussionPath(eventId: number): string {
  return `/events/${eventId}?discussion=1`;
}
