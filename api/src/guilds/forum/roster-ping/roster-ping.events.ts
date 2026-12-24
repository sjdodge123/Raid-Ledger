/**
 * ROK-2390 — the in-process event that hands a sent roster ping to the
 * Discord listener, so this core module never imports the Discord module.
 */
import type { RosterPingSubject } from './roster-ping.subject';

/** EventEmitter2 event name, emitted once per claimed (sent) ping. */
export const ROSTER_PING_SENT = 'event-roster-ping.sent';

/** Payload of `ROSTER_PING_SENT`. */
export type RosterPingSent = RosterPingSubject & {
  /** The author's display name, for the mention prefix. */
  authorName: string;
  /** Real Discord snowflakes to @mention, author excluded; never empty. */
  discordIds: string[];
};
