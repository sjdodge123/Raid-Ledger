/**
 * Terminal-state banner for the scheduling poll (ROK-1545 / ROK-1540 P1-3).
 *
 * Replaces the single amber "This poll is read-only. Voting is closed." that
 * covered lock-in, cancellation and expiry alike (audit F-01/F-02/F-04) with
 * three banners that each say what actually happened:
 *   - locked in → the winning time + a link to the created event
 *   - cancelled → visually distinct, carrying the operator's reason
 *   - expired  → "the deadline passed without a lock-in" + the next action
 *   - locked in, event since cancelled (ROK-2330) → a greyed-out "Event
 *     cancelled" state with no "Locked in" claim and no link to the dead
 *     event (operator ruling 2026-12-08: neutral, not red)
 *
 * It sits BELOW the kept poll header (operator ruling 2026-09-13) and keeps
 * `data-testid="read-only-banner"`, which the shipped smoke specs resolve.
 * `role="status"` so a state change is announced rather than silently
 * repainting (P1-4 wants this across the surface; it is free here).
 */
import type { JSX } from 'react';
import { Link } from 'react-router-dom';
import { formatSlotTime } from './scheduling-slot-time';

/** The four-state lifecycle the server derives (`pollStatus`). */
export type SchedulingPollStatus = 'open' | 'locked_in' | 'cancelled' | 'closed';

export interface SchedulingTerminalBannerProps {
  pollStatus: SchedulingPollStatus;
  /** ISO start time the lock-in selected. */
  lockedInTime: string | null;
  /** The operator's cancellation reason, when one was given. */
  cancelReason: string | null;
  /** The event a lock-in produced, for the "Open the event" link. */
  linkedEventId: number | null;
  /**
   * ROK-2330: ISO time the lock-in's event was cancelled. Set → the locked-in
   * banner becomes the cancelled-event state.
   */
  linkedEventCancelledAt?: string | null;
  /**
   * ROK-1610: on an EXPIRED poll the organiser may still finish it at a time
   * its members already voted for. The label of that slot, or null when there
   * is no such action (a member is looking, or every slot has passed) — then
   * the expired body keeps its "start a new poll" copy.
   */
  lockInLabel?: string | null;
  /** ROK-1610: open the confirm for the slot `lockInLabel` names. */
  onLockIn?: (() => void) | undefined;
  /**
   * Review fix: the poll is `closed` because every proposed time has passed,
   * NOT because the deadline ran out — suggesting is still open, so the copy
   * matches the Discord card's "suggest a new time or start a new poll"
   * instead of telling the reader the deadline passed.
   */
  timesPassed?: boolean;
}

/**
 * Tint per ending — cyan wins, danger cancels, warning runs out. `danger` /
 * `warning` are tokens that repaint per scheme at any alpha (TDB:1770); `cyan`
 * is the raw accent whose `-500/10` + `-500/40` pair `index.css` remaps for
 * the light schemes (`docs/design-system.md` §4.7).
 */
const TINTS: Record<Exclude<SchedulingPollStatus, 'open'>, string> = {
  locked_in: 'border-cyan-500/40 bg-cyan-500/10',
  cancelled: 'border-danger/40 bg-danger/10',
  closed: 'border-warning/30 bg-warning/10',
};

/** Eyebrow label per ending. */
const LABELS: Record<Exclude<SchedulingPollStatus, 'open'>, string> = {
  locked_in: 'Locked in',
  cancelled: 'Poll cancelled',
  closed: 'Poll expired',
};

/** Eyebrow text colour per ending. */
const LABEL_TINTS: Record<Exclude<SchedulingPollStatus, 'open'>, string> = {
  locked_in: 'text-cyan-300',
  cancelled: 'text-danger',
  closed: 'text-warning',
};

/** Body of the locked-in banner: the winning time, then the event link. */
function LockedInBody(props: {
  lockedInTime: string | null;
  linkedEventId: number | null;
}): JSX.Element {
  const { lockedInTime, linkedEventId } = props;
  return (
    <>
      <p className="mt-0.5 text-lg font-semibold text-foreground">
        {lockedInTime ? formatSlotTime(lockedInTime).label : 'Time confirmed'}
      </p>
      <p className="mt-1 text-xs text-secondary">
        {linkedEventId ? (
          <Link
            data-testid="terminal-event-link"
            to={`/events/${linkedEventId}`}
            className="text-cyan-300 underline"
          >
            Open the event →
          </Link>
        ) : (
          'The poll is settled — nothing more to do here.'
        )}
      </p>
    </>
  );
}

/** Body of the cancelled banner: the operator's reason, then what follows. */
function CancelledBody({ reason }: { reason: string | null }): JSX.Element {
  return (
    <>
      <p className="mt-1 text-sm text-foreground">
        {reason ? `“${reason}”` : 'No reason was given.'}
      </p>
      <p className="mt-1 text-xs text-secondary">
        Nothing more to do here — you'll be notified if it re-runs.
      </p>
    </>
  );
}

/**
 * ROK-2330: body of a lock-in whose event was cancelled afterwards. Names the
 * time it had locked, says it is off, and offers no link to the dead event.
 */
function EventCancelledBody(props: {
  lockedInTime: string | null;
}): JSX.Element {
  const time = props.lockedInTime
    ? formatSlotTime(props.lockedInTime).label
    : null;
  return (
    <>
      <p className="mt-1 text-sm text-foreground">
        {time
          ? `This poll locked in ${time}, but that event was cancelled.`
          : 'This poll locked in a time, but that event was cancelled.'}
      </p>
      <p className="mt-1 text-xs text-secondary">
        Start a new poll from the game to pick another time.
      </p>
    </>
  );
}

/**
 * Body of the expired banner: what happened, then the next action.
 *
 * ROK-1610: when the organiser can still finish the poll (`lockInLabel` +
 * `onLockIn`), the next action is scheduling the time its voters already
 * picked — not re-polling. Everyone else keeps the original copy.
 */
function ExpiredBody(props: {
  lockInLabel: string | null;
  onLockIn?: (() => void) | undefined;
  timesPassed?: boolean | undefined;
}): JSX.Element {
  const { lockInLabel, onLockIn, timesPassed } = props;
  const canSchedule = lockInLabel !== null && onLockIn !== undefined;
  return (
    <>
      <p className="mt-1 text-sm text-foreground">
        {timesPassed
          ? 'Every proposed time has passed, so these times are no longer votable.'
          : 'The deadline passed without a lock-in, so these times are no longer votable.'}
      </p>
      <p
        data-testid="expired-banner-next-step"
        className="mt-1 text-xs text-secondary"
      >
        {canSchedule
          ? 'The members who voted already picked a time that is still ahead — schedule it without re-polling.'
          : timesPassed
            ? 'Suggest a new time below, or start a new poll from the game.'
            : 'Start a new poll from the game, or ask an organiser to re-run this one.'}
      </p>
      {canSchedule && (
        <button
          type="button"
          data-testid="expired-lock-in-action"
          onClick={onLockIn}
          className="mt-3 min-h-[44px] sm:min-h-[36px] w-full sm:w-auto inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-cyan-500 bg-cyan-600 px-4 py-2 text-sm font-semibold text-foreground shadow-md transition-colors hover:bg-cyan-500 active:bg-cyan-700"
        >
          Schedule {lockInLabel}
        </button>
      )}
    </>
  );
}

/**
 * ROK-2330 / operator ruling 2026-12-08: a lock-in whose event was cancelled
 * is greyed out, not red — the §4.7 neutral panel (`bg-overlay/30
 * border-edge`), which flips with the theme, with a `text-muted` eyebrow.
 */
const EVENT_CANCELLED_LOOK = {
  tint: 'border-edge bg-overlay/30',
  label: 'Event cancelled',
  labelTint: 'text-muted',
} as const;

/** The banner's look: a lock-in whose event was cancelled reads greyed out. */
function resolveLook(
  pollStatus: Exclude<SchedulingPollStatus, 'open'>,
  eventCancelled: boolean,
): { tint: string; label: string; labelTint: string } {
  if (eventCancelled) return EVENT_CANCELLED_LOOK;
  return {
    tint: TINTS[pollStatus],
    label: LABELS[pollStatus],
    labelTint: LABEL_TINTS[pollStatus],
  };
}

/** Terminal-state banner — renders nothing while the poll is still open. */
export function SchedulingTerminalBanner(
  props: SchedulingTerminalBannerProps,
): JSX.Element | null {
  const { pollStatus, lockedInTime, cancelReason, linkedEventId } = props;
  if (pollStatus === 'open') return null;
  const eventCancelled =
    pollStatus === 'locked_in' && Boolean(props.linkedEventCancelledAt);
  const look = resolveLook(pollStatus, eventCancelled);
  return (
    <div
      data-testid="read-only-banner"
      data-poll-status={pollStatus}
      data-event-cancelled={eventCancelled ? 'true' : undefined}
      role="status"
      className={`rounded-lg border p-3 ${look.tint}`}
    >
      <p className={`text-xs uppercase tracking-wider ${look.labelTint}`}>
        {look.label}
      </p>
      {eventCancelled && <EventCancelledBody lockedInTime={lockedInTime} />}
      {pollStatus === 'locked_in' && !eventCancelled && (
        <LockedInBody
          lockedInTime={lockedInTime}
          linkedEventId={linkedEventId}
        />
      )}
      {pollStatus === 'cancelled' && <CancelledBody reason={cancelReason} />}
      {pollStatus === 'closed' && (
        <ExpiredBody
          lockInLabel={props.lockInLabel ?? null}
          onLockIn={props.onLockIn}
          timesPassed={props.timesPassed}
        />
      )}
    </div>
  );
}
