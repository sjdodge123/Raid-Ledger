/**
 * What an `@event` pings about: an event, or a scheduling poll (a
 * `community_lineup_matches` row), whose thread may come before any event
 * or stand in for the one being rescheduled.
 */
export type RosterPingSubject = { eventId: number } | { matchId: number };

/** `event 7` / `poll 7`, for log lines. */
export function subjectLabel(s: RosterPingSubject): string {
  return 'eventId' in s ? `event ${s.eventId}` : `poll ${s.matchId}`;
}
