/**
 * Terminal-body line builders for the scheduling poll embed (ROK-1549,
 * ROK-1604, ROK-1607). Extracted from `discord-embed-scheduling.helpers.ts`
 * (ROK-2418) so that file stays under the line cap once the "locked in, but
 * the event was cancelled" body joined the terminal family.
 */
import { sortSchedulingSlots } from '@raid-ledger/contract';
import { sanitizeName } from '../embeds/embed-roster.helpers';
import type {
  SchedulingPollEmbedData,
  SchedulingPollSlot,
} from './discord-embed-scheduling.types';

/** ROK-1549 (S1-AC3): longest cancellation reason rendered before `…`. */
const MAX_REASON_CHARS = 300;

/** ROK-1604 (S3-AC3): mirrors the web expired banner's sentence family. */
const EXPIRED_HINT =
  '*The deadline passed without a lock-in — start a new poll to pick a time.*';

/**
 * ROK-1607: the other way a poll ends — the deadline may still be hours away,
 * but every time on it is in the past, so there is nothing left to vote for.
 * Suggesting IS still open (the match is `scheduling`), hence the ask.
 */
const TIMES_PASSED_HINT =
  '*Every proposed time has passed — suggest a new time or start a new poll.*';

/** ROK-2418: mirrors the web `EventCancelledBody` second line (ROK-2330). */
const EVENT_CANCELLED_HINT =
  '*Start a new poll from the game to pick another time.*';

/** Unix seconds for an ISO instant. */
export function unixSeconds(iso: string): number {
  return Math.floor(new Date(iso).getTime() / 1000);
}

/**
 * Format a slot time as a Discord timestamp (description surface only).
 * ROK-2295: exported so a poll's voted lines use the embed's one format.
 */
export function formatSlotTimestamp(iso: string): string {
  return `<t:${unixSeconds(iso)}:f>`;
}

/**
 * ROK-1549 (S1-AC3): the persisted cancellation reason, capped then escaped
 * (mentions defanged, markdown + masked-link markers escaped). A blank reason
 * yields no line — never `Reason: null`.
 */
export function reasonLines(reason: string | null | undefined): string[] {
  const trimmed = reason?.trim();
  if (!trimmed) return [];
  const capped =
    trimmed.length > MAX_REASON_CHARS
      ? `${sanitizeName(trimmed.slice(0, MAX_REASON_CHARS))}…`
      : sanitizeName(trimmed);
  return ['', `**Reason:** ${capped}`];
}

/** ROK-1604 (S3-AC3): the leading time, only when some slot drew a vote. */
export function leadingTimeLines(slots: SchedulingPollSlot[]): string[] {
  // ROK-1617: the first slot SOMEBODY picked, in the shared order. An
  // unanswered slot (net 0) outranks one that is 1 yes / 2 no (net -1), and
  // lock-in only ever offers yes-supported slots — so taking `[0]` here could
  // name no time at all while the lock-in button still offered one.
  const leader = sortSchedulingSlots(slots).find((slot) => slot.voteCount > 0);
  if (!leader) return [];
  return ['', `Leading time was ${formatSlotTimestamp(leader.proposedTime)}`];
}

/**
 * ROK-1607: which ending to name on an expired card. The deadline sentence
 * only applies when the deadline is what shut the poll; a poll killed by its
 * own times running out says so instead.
 */
export function expiredHint(data: SchedulingPollEmbedData): string {
  const now = Date.now();
  const deadlinePassed = data.deadline
    ? new Date(data.deadline).getTime() <= now
    : false;
  const someSlotIsFuture = data.slots.some(
    (s) => new Date(s.proposedTime).getTime() > now,
  );
  return !deadlinePassed && data.slots.length > 0 && !someSlotIsFuture
    ? TIMES_PASSED_HINT
    : EXPIRED_HINT;
}

/**
 * ROK-2418: a locked-in poll whose linked event was cancelled afterwards.
 * Copy mirrors the web `EventCancelledBody` (ROK-2330): names the time it
 * had locked, says it is off, and points at starting over — no event link.
 */
export function eventCancelledLines(
  lockedInTime: string | null | undefined,
): string[] {
  const head = lockedInTime
    ? `*This poll locked in ${formatSlotTimestamp(lockedInTime)}, but that event was cancelled.*`
    : '*This poll locked in a time, but that event was cancelled.*';
  return ['', head, EVENT_CANCELLED_HINT];
}
