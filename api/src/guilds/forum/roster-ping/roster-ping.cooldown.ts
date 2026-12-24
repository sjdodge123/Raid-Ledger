/**
 * ROK-2390 R3 — one roster ping per event (or poll) per 10 minutes, across every
 * surface (web, hub Discord post, planning Discord post). Redis `SET NX EX`
 * so the API and every worker share one claim.
 */
import type { RosterPingSubject } from './roster-ping.subject';

/** The cooldown window. */
export const ROSTER_PING_COOLDOWN_SECONDS = 600;

/** The Redis calls the claim needs (ioredis satisfies it). */
export interface CooldownRedis {
  set(
    key: string,
    value: string,
    secondsToken: 'EX',
    seconds: number,
    nx: 'NX',
  ): Promise<'OK' | null>;
  pttl(key: string): Promise<number>;
}

/** The claim result: claimed, or how long until the next ping may go. */
export type RosterPingClaim =
  { claimed: true } | { claimed: false; retryInSec: number };

/** The subject-scoped (surface-agnostic) cooldown key. */
export function rosterPingCooldownKey(subject: RosterPingSubject): string {
  if ('eventId' in subject) {
    return `event-roster-ping:cooldown:${subject.eventId}`;
  }
  return `event-roster-ping:cooldown:poll:${subject.matchId}`;
}

/** Seconds until the claim frees up; at least 1 (a vanished key reads -2). */
export function retryInSecFromPttl(pttlMs: number): number {
  return Math.max(1, Math.ceil(pttlMs / 1000));
}

/**
 * Claim the subject's ping window. The value is the claim time (epoch ms).
 * Throws when Redis does — the caller fails closed.
 */
export async function claimRosterPing(
  redis: CooldownRedis,
  subject: RosterPingSubject,
  now: Date,
): Promise<RosterPingClaim> {
  const key = rosterPingCooldownKey(subject);
  const ok = await redis.set(
    key,
    String(now.getTime()),
    'EX',
    ROSTER_PING_COOLDOWN_SECONDS,
    'NX',
  );
  if (ok === 'OK') return { claimed: true };
  return {
    claimed: false,
    retryInSec: retryInSecFromPttl(await redis.pttl(key)),
  };
}
