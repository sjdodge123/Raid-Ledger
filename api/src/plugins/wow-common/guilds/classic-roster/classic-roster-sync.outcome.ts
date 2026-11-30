/**
 * ROK-2266 — pure mapping of a Classic sync result to the cron tally and to
 * the Sync now HTTP outcome (spec error-handling matrix).
 */
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { BlizzardRosterSyncOutcome } from '@raid-ledger/contract';
import { CLASSIC_ROSTER_SYNC_OFF_MESSAGE } from './classic-roster.switch';
import type { ClassicRosterSyncResult } from './classic-roster-sync.service';

/** One Classic cron run's outcome counts (summary log). */
export interface ClassicRosterSyncTally {
  ok: number;
  notFound: number;
  unavailable: number;
  rateLimited: number;
  error: number;
  skipped: number;
}

/** 409 copy when the hub's realm/guild slug changed while syncing. */
export const CLASSIC_SYNC_SUPERSEDED_MESSAGE =
  "The guild's Blizzard realm or slug changed while syncing — run it again";

/** 404 copy when the hub fails the Classic gate (any Forever hub, AC13b). */
export const CLASSIC_SYNC_NOT_CLASSIC_MESSAGE =
  'Not a Classic guild with a Blizzard slug';

/** 503 copy when Blizzard kept answering 429 after the D5 retries. */
export const CLASSIC_SYNC_RATE_LIMITED_MESSAGE =
  'Blizzard is rate limiting, try again shortly';

export function emptyClassicTally(): ClassicRosterSyncTally {
  return {
    ok: 0,
    notFound: 0,
    unavailable: 0,
    rateLimited: 0,
    error: 0,
    skipped: 0,
  };
}

/** Bucket one result (`stale`/`superseded`/`skipped_empty`/… → skipped). */
export function countClassicResult(
  tally: ClassicRosterSyncTally,
  res: ClassicRosterSyncResult,
): void {
  if (res.status === 'ok') tally.ok += 1;
  else if (res.status === 'not_found') tally.notFound += 1;
  else if (res.status === 'unavailable') tally.unavailable += 1;
  else if (res.status === 'rate_limited') tally.rateLimited += 1;
  else if (res.status === 'mismatch') tally.error += 1;
  else tally.skipped += 1;
}

/** A 200 Sync now outcome (status + members written). */
export interface ClassicHttpOutcome {
  status: BlizzardRosterSyncOutcome;
  members: number;
}

/**
 * Map a Sync now result: 200 for ok / not_found / skipped_empty /
 * unavailable / stale; every other status throws its HTTP error.
 */
export function toClassicHttpOutcome(
  res: ClassicRosterSyncResult,
): ClassicHttpOutcome {
  switch (res.status) {
    case 'ok':
      return { status: 'ok', members: res.updated + res.inserted };
    case 'not_found':
    case 'skipped_empty':
    case 'unavailable':
    case 'stale':
      return { status: res.status, members: 0 };
    case 'disabled':
      throw new ForbiddenException(CLASSIC_ROSTER_SYNC_OFF_MESSAGE);
    case 'skipped':
      // The only Sync now 404: the service gate refused the hub (D2/D3).
      throw new NotFoundException(CLASSIC_SYNC_NOT_CLASSIC_MESSAGE);
    case 'superseded':
      throw new ConflictException(CLASSIC_SYNC_SUPERSEDED_MESSAGE);
    case 'mismatch':
      throw new UnprocessableEntityException(res.reason);
    case 'rate_limited':
      throw new ServiceUnavailableException(CLASSIC_SYNC_RATE_LIMITED_MESSAGE);
  }
}
