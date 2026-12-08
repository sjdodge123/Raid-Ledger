/**
 * ROK-1545 (P1-3) — terminal poll states say what happened.
 *
 * Today ONE amber "This poll is read-only. Voting is closed." covers lock-in,
 * cancellation and expiry alike (audit F-01/F-02/F-04). These tests pin the
 * three distinct endings:
 *   AC1 locked-in names the winning time and links the created event.
 *   AC2 cancelled is textually distinct and renders the operator's reason.
 *   AC3 expired says the deadline passed without a lock-in + the next action.
 * The container keeps `data-testid="read-only-banner"` — the shipped smoke
 * specs resolve that id — and is a `role="status"` live region.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/render-helpers';
import { SchedulingTerminalBanner } from '../SchedulingTerminalBanner';

const LOCKED_TIME = '2026-06-10T20:00:00.000Z';

describe('SchedulingTerminalBanner (ROK-1545)', () => {
  it('renders nothing while the poll is open', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="open"
        lockedInTime={null}
        cancelReason={null}
        linkedEventId={null}
      />,
    );
    expect(screen.queryByTestId('read-only-banner')).toBeNull();
  });

  it('AC1 — locked in names the winning time and links the created event', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="locked_in"
        lockedInTime={LOCKED_TIME}
        cancelReason={null}
        linkedEventId={314}
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveTextContent(/locked in/i);
    // The winning time, not a generic "voting is closed".
    expect(banner).toHaveTextContent(
      new Date(LOCKED_TIME).toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    );
    expect(banner).not.toHaveTextContent(/voting is closed/i);
    expect(screen.getByTestId('terminal-event-link')).toHaveAttribute(
      'href',
      '/events/314',
    );
  });

  it('tints the event link with a class the light schemes repaint', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="locked_in"
        lockedInTime={LOCKED_TIME}
        cancelReason={null}
        linkedEventId={314}
      />,
    );
    // index.css repaints text-cyan-300 to cyan-800 on light schemes; the old
    // text-cyan-200 was not repainted and read near-invisible in default-light.
    const link = screen.getByTestId('terminal-event-link');
    expect(link).toHaveClass('text-cyan-300');
    expect(link).not.toHaveClass('text-cyan-200');
  });

  it('AC1 — locked in with no linked event still names the time, without a link', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="locked_in"
        lockedInTime={LOCKED_TIME}
        cancelReason={null}
        linkedEventId={null}
      />,
    );
    expect(screen.getByTestId('read-only-banner')).toHaveTextContent(
      /locked in/i,
    );
    expect(screen.queryByTestId('terminal-event-link')).toBeNull();
  });

  it('AC2 — cancelled renders the operator reason and is distinct from locked in', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="cancelled"
        lockedInTime={null}
        cancelReason="Half the roster is out for the holiday."
        linkedEventId={null}
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).toHaveTextContent(/poll cancelled/i);
    expect(banner).toHaveTextContent('Half the roster is out for the holiday.');
    expect(banner).not.toHaveTextContent(/locked in/i);
    expect(banner).toHaveAttribute('data-poll-status', 'cancelled');
  });

  it('AC2 — cancelled without a reason says so rather than rendering an empty quote', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="cancelled"
        lockedInTime={null}
        cancelReason={null}
        linkedEventId={null}
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).toHaveTextContent(/poll cancelled/i);
    expect(banner).toHaveTextContent(/no reason was given/i);
  });

  /**
   * ROK-1546 AC4 — every terminal/read-only ending is an announced live
   * region, not a silently-swapped div. A screen-reader user who has the
   * ladder focused when the poll locks in, is cancelled or expires must hear
   * what happened; `role="status"` (implicit `aria-live="polite"`) is what
   * carries that, so it is asserted per variant rather than once.
   */
  it.each([
    ['locked_in' as const, /locked in/i],
    ['cancelled' as const, /poll cancelled/i],
    ['closed' as const, /poll expired/i],
  ])('AC4 — the %s banner is a role=status live region', (status, copy) => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus={status}
        lockedInTime={LOCKED_TIME}
        cancelReason="Half the roster is out."
        linkedEventId={null}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(copy);
  });

  it('AC3 — expired says the deadline passed without a lock-in and what happens next', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="closed"
        lockedInTime={null}
        cancelReason={null}
        linkedEventId={null}
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).toHaveTextContent(/the deadline passed without a lock-in/i);
    expect(banner).toHaveTextContent(/start a new poll/i);
    expect(banner).toHaveAttribute('data-poll-status', 'closed');
    // ROK-1610: no lock-in offered when the props are absent.
    expect(screen.queryByTestId('expired-lock-in-action')).toBeNull();
  });

  /**
   * ROK-1610 — the organiser of an expired poll whose leading time is still
   * ahead gets a primary that names that time, in place of the "start a new
   * poll" advice. The button is the banner's whole contribution: the confirm
   * and the write live in the composite.
   */
  it('ROK-1610 — an expired poll with a lock-in offers "Schedule <time>"', async () => {
    const onLockIn = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="closed"
        lockedInTime={null}
        cancelReason={null}
        linkedEventId={null}
        lockInLabel="Sat, Oct 10, 9:00 PM"
        onLockIn={onLockIn}
      />,
    );
    const action = screen.getByTestId('expired-lock-in-action');
    expect(action).toHaveTextContent('Schedule Sat, Oct 10, 9:00 PM');
    expect(screen.queryByText(/start a new poll/i)).toBeNull();

    await user.click(action);
    expect(onLockIn).toHaveBeenCalledTimes(1);
  });

  it('ROK-1610 — a lock-in label without a handler shows no action', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="closed"
        lockedInTime={null}
        cancelReason={null}
        linkedEventId={null}
        lockInLabel="Sat, Oct 10, 9:00 PM"
      />,
    );
    expect(screen.queryByTestId('expired-lock-in-action')).toBeNull();
    expect(screen.getByTestId('read-only-banner')).toHaveTextContent(
      /start a new poll/i,
    );
  });
});

describe('SchedulingTerminalBanner — linked event cancelled (ROK-2330)', () => {
  it('drops the "Locked in" claim and the event link once the event is cancelled', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="locked_in"
        lockedInTime={LOCKED_TIME}
        cancelReason={null}
        linkedEventId={314}
        linkedEventCancelledAt="2026-06-09T12:00:00.000Z"
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).toHaveAttribute('data-event-cancelled', 'true');
    expect(banner).toHaveTextContent(/event cancelled/i);
    expect(banner).not.toHaveTextContent(/^locked in/i);
    expect(banner).toHaveTextContent(/that event was cancelled/i);
    expect(screen.queryByTestId('terminal-event-link')).toBeNull();
  });

  it('is greyed out on the neutral panel, never the red danger tint (ruling 2026-12-08)', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="locked_in"
        lockedInTime={LOCKED_TIME}
        cancelReason={null}
        linkedEventId={314}
        linkedEventCancelledAt="2026-06-09T12:00:00.000Z"
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).toHaveClass('border-edge', 'bg-overlay/30');
    expect(banner.className, 'the cancelled-event banner must not be red').not.toMatch(/danger/);
    const eyebrow = screen.getByText(/event cancelled/i);
    expect(eyebrow).toHaveClass('text-muted');
    expect(eyebrow.className).not.toMatch(/danger/);
  });

  it('keeps the locked-in banner and link while the event is live', () => {
    renderWithProviders(
      <SchedulingTerminalBanner
        pollStatus="locked_in"
        lockedInTime={LOCKED_TIME}
        cancelReason={null}
        linkedEventId={314}
        linkedEventCancelledAt={null}
      />,
    );
    const banner = screen.getByTestId('read-only-banner');
    expect(banner).not.toHaveAttribute('data-event-cancelled');
    expect(banner).toHaveTextContent(/^locked in/i);
    expect(screen.getByTestId('terminal-event-link')).toBeInTheDocument();
  });
});
