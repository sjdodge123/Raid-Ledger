import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { hasRestoreDayScrollFlag } from '../../components/calendar/day-scroll-restore-flag';
const { mockGameTimeWidget } = vi.hoisted(() => ({
    mockGameTimeWidget: vi.fn(),
}));
vi.mock('../../components/features/game-time/GameTimeWidget', () => ({
    GameTimeWidget: (props: unknown) => {
        mockGameTimeWidget(props);
        return <div data-testid="game-time-widget-proxy" />;
    },
}));

import { EventDetailGameTimeWidget, EventDetailTopbar, MobileQuickInfo, MoreActionsMenu } from './EventDetailSubComponents';
import type { ComponentProps } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const defaultProps = {
    fromCalendar: false,
    navState: null as ComponentProps<typeof EventDetailTopbar>['navState'],
    hasHistory: false,
    isAuthenticated: true,
    canManageRoster: true,
    isCancelled: false,
    isEnded: false,
    eventId: 1,
    onInvite: vi.fn(),
    onReschedule: vi.fn(),
    onCancel: vi.fn(),
    onDelete: vi.fn(),
    onSeriesAction: vi.fn(),
    recurrenceGroupId: null as string | null,
};

function renderTopbar(overrides: Partial<typeof defaultProps> = {}) {
    return render(
        <MemoryRouter>
            <EventDetailTopbar {...defaultProps} {...overrides} />
        </MemoryRouter>,
    );
}

/** Clicks "Back to Calendar" at `width` and returns the router state the calendar route receives. */
async function clickBackToCalendar(calendarView: string, width: number): Promise<unknown> {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    const user = userEvent.setup();
    let seen: unknown = 'not reached';
    function CalendarProbe(): null {
        seen = useLocation().state;
        return null;
    }
    const view = render(
        <MemoryRouter initialEntries={['/events/1']}>
            <Routes>
                <Route path="/events/1" element={<EventDetailTopbar {...defaultProps} fromCalendar navState={{ calendarDate: '2026-03-10', calendarView }} />} />
                <Route path="/calendar" element={<CalendarProbe />} />
            </Routes>
        </MemoryRouter>,
    );
    try {
        await user.click(screen.getByRole('button', { name: 'Go back' }));
        if (seen === 'not reached') throw new Error('the calendar route was never reached');
        return seen;
    } finally {
        view.unmount();
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    }
}

describe('EventDetailTopbar — delete button', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('shows Delete Event button for managers', () => {
        renderTopbar();
        expect(screen.getByRole('button', { name: 'Delete Event' })).toBeInTheDocument();
    });

    it('does not show Delete Event for non-managers', () => {
        renderTopbar({ canManageRoster: false });
        expect(screen.queryByRole('button', { name: 'Delete Event' })).not.toBeInTheDocument();
    });

    it('shows Delete Event even when cancelled (for cleanup)', () => {
        renderTopbar({ isCancelled: true });
        expect(screen.getByRole('button', { name: 'Delete Event' })).toBeInTheDocument();
    });

    it('calls onDelete when Delete Event is clicked for non-series', async () => {
        const onDelete = vi.fn();
        const user = userEvent.setup();
        renderTopbar({ onDelete });
        await user.click(screen.getByRole('button', { name: 'Delete Event' }));
        expect(onDelete).toHaveBeenCalledOnce();
    });
});

describe('EventDetailTopbar — series event behavior', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('calls onSeriesAction with "edit" for series events on Edit click', async () => {
        const onSeriesAction = vi.fn();
        const user = userEvent.setup();
        renderTopbar({ recurrenceGroupId: 'abc-123', onSeriesAction });
        await user.click(screen.getByRole('button', { name: 'Edit Event' }));
        expect(onSeriesAction).toHaveBeenCalledWith('edit');
    });

    it('calls onSeriesAction with "cancel" for series events on Cancel click', async () => {
        const onSeriesAction = vi.fn();
        const user = userEvent.setup();
        renderTopbar({ recurrenceGroupId: 'abc-123', onSeriesAction });
        await user.click(screen.getByRole('button', { name: 'Cancel Event' }));
        expect(onSeriesAction).toHaveBeenCalledWith('cancel');
    });

    it('calls onSeriesAction with "delete" for series events on Delete click', async () => {
        const onSeriesAction = vi.fn();
        const user = userEvent.setup();
        renderTopbar({ recurrenceGroupId: 'abc-123', onSeriesAction });
        await user.click(screen.getByRole('button', { name: 'Delete Event' }));
        expect(onSeriesAction).toHaveBeenCalledWith('delete');
    });

    it('navigates directly on Edit for non-series events', async () => {
        const onSeriesAction = vi.fn();
        const user = userEvent.setup();
        renderTopbar({ recurrenceGroupId: null, onSeriesAction });
        await user.click(screen.getByRole('button', { name: 'Edit Event' }));
        expect(onSeriesAction).not.toHaveBeenCalled();
    });

    it('calls onCancel directly for non-series cancel', async () => {
        const onCancel = vi.fn();
        const onSeriesAction = vi.fn();
        const user = userEvent.setup();
        renderTopbar({ recurrenceGroupId: null, onCancel, onSeriesAction });
        await user.click(screen.getByRole('button', { name: 'Cancel Event' }));
        expect(onCancel).toHaveBeenCalledOnce();
        expect(onSeriesAction).not.toHaveBeenCalled();
    });
});

describe('Regression: ROK-761 — back button mobile touch target', () => {
    it('renders a back button with accessible label', () => {
        renderTopbar();
        const backBtn = screen.getByRole('button', { name: 'Go back' });
        expect(backBtn).toBeInTheDocument();
    });

    it('back button is tappable', async () => {
        const user = userEvent.setup();
        renderTopbar();
        const backBtn = screen.getByRole('button', { name: 'Go back' });
        await user.click(backBtn);
        // Should not throw — button is interactive
        expect(backBtn).toBeEnabled();
    });

    it('shows "Back to Calendar" text when navigated from calendar', () => {
        renderTopbar({ fromCalendar: true, navState: { calendarDate: '2026-03-10' } });
        const backBtn = screen.getByRole('button', { name: 'Go back' });
        expect(backBtn).toHaveTextContent('\u2190 Back to Calendar');
    });

    it('Back to Calendar from the phone Day view asks the calendar to restore its scroll (ROK-2303)', async () => {
        expect(hasRestoreDayScrollFlag(await clickBackToCalendar('day', 375))).toBe(true);
    });

    it('Back to Calendar from phone Month or Schedule, or from desktop Day, scrolls to top as before (no flag)', async () => {
        const cases: Array<[string, number]> = [['month', 375], ['schedule', 375], ['day', 1024], ['week', 1024]];
        for (const [calendarView, width] of cases) {
            expect(hasRestoreDayScrollFlag(await clickBackToCalendar(calendarView, width)), `${calendarView} at ${width}px`).toBe(false);
        }
    });

    it('ROK-2344: the back control is a 44px target (sized by .event-detail-back at every width)', () => {
        renderTopbar();
        expect(screen.getByRole('button', { name: 'Go back' })).toHaveClass('event-detail-back');
        const css = readFileSync(resolve(__dirname, '../event-detail-page.css'), 'utf-8');
        const base = /^\.event-detail-back \{([^}]*)\}/m.exec(css)?.[1] ?? '';
        expect(base).toMatch(/min-height:\s*44px/);
        expect(base).toMatch(/min-width:\s*44px/);
    });

    it('shows "Back" text when not from calendar', () => {
        renderTopbar({ fromCalendar: false });
        const backBtn = screen.getByRole('button', { name: 'Go back' });
        expect(backBtn).toHaveTextContent('\u2190 Back');
    });
});

describe('ROK-886: MoreActionsMenu — overflow menu', () => {
    const menuProps = {
        onReschedule: vi.fn(),
        onCancel: vi.fn(),
        onDelete: vi.fn(),
    };

    beforeEach(() => { vi.clearAllMocks(); });

    it('renders a button with aria-label "More actions"', () => {
        render(<MoreActionsMenu {...menuProps} />);
        expect(screen.getByRole('button', { name: 'More actions' })).toBeInTheDocument();
    });

    it('dropdown is hidden by default', () => {
        render(<MoreActionsMenu {...menuProps} />);
        expect(screen.queryByRole('menuitem', { name: 'Reschedule' })).not.toBeInTheDocument();
    });

    it('opens dropdown with all items when clicked', async () => {
        const user = userEvent.setup();
        render(<MoreActionsMenu {...menuProps} />);
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        expect(screen.getByRole('menuitem', { name: 'Reschedule' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Cancel Event' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Delete Event' })).toBeInTheDocument();
    });

    it('calls onReschedule and closes menu when Reschedule is clicked', async () => {
        const user = userEvent.setup();
        render(<MoreActionsMenu {...menuProps} />);
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Reschedule' }));
        expect(menuProps.onReschedule).toHaveBeenCalledOnce();
        expect(screen.queryByRole('menuitem', { name: 'Reschedule' })).not.toBeInTheDocument();
    });

    it('calls onCancel and closes menu when Cancel Event is clicked', async () => {
        const user = userEvent.setup();
        render(<MoreActionsMenu {...menuProps} />);
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Cancel Event' }));
        expect(menuProps.onCancel).toHaveBeenCalledOnce();
        expect(screen.queryByRole('menuitem', { name: 'Cancel Event' })).not.toBeInTheDocument();
    });

    it('calls onDelete and closes menu when Delete Event is clicked', async () => {
        const user = userEvent.setup();
        render(<MoreActionsMenu {...menuProps} />);
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete Event' }));
        expect(menuProps.onDelete).toHaveBeenCalledOnce();
        expect(screen.queryByRole('menuitem', { name: 'Delete Event' })).not.toBeInTheDocument();
    });

    it('ROK-2344: the menu sits in a dialog; Escape closes it and focus returns to "More actions"', async () => {
        const user = userEvent.setup();
        render(<MoreActionsMenu {...menuProps} />);
        const trigger = screen.getByRole('button', { name: 'More actions' });
        await user.click(trigger);
        expect(screen.getByRole('dialog', { name: 'More actions' })).toContainElement(screen.getByRole('menu', { name: 'More actions' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        await waitFor(() => expect(trigger).toHaveFocus());
    });
});

describe('ROK-886: TopbarManagerButtons — mobile overflow menu present', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('renders a "More actions" button for mobile overflow', () => {
        renderTopbar();
        expect(screen.getByRole('button', { name: 'More actions' })).toBeInTheDocument();
    });

    it('mobile layout shows Edit button (shortened label)', () => {
        renderTopbar();
        expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    });
});

describe('ROK-1040: EventDetailGameTimeWidget avatar bridge', () => {
    beforeEach(() => {
        mockGameTimeWidget.mockClear();
    });

    it('passes rich attendee fields and gameId through to GameTimeWidget', () => {
        render(
            <MemoryRouter>
                <EventDetailGameTimeWidget
                    rosterAssignments={null}
                    isAuthenticated
                    event={{
                        startTime: '2026-02-09T19:00:00Z',
                        endTime: '2026-02-09T22:00:00Z',
                        title: 'Raid Night',
                        description: 'Bring snacks',
                        game: { id: 42, name: 'Rocket League', slug: 'rocket-league', coverUrl: 'cover.jpg' },
                        creator: { username: 'host' },
                    } as never}
                    roster={{
                        count: 1,
                        signups: [{
                            user: {
                                id: 7,
                                username: 'Player One',
                                avatar: 'discord-hash',
                                discordId: 'discord-id',
                                customAvatarUrl: '/avatars/player-one.png',
                                characters: [{ gameId: 42, name: 'Main', avatarUrl: 'character.png' }],
                            },
                        }],
                    } as never}
                />
            </MemoryRouter>,
        );

        expect(mockGameTimeWidget).toHaveBeenCalledWith(expect.objectContaining({
            gameId: 42,
            attendees: [{
                id: 7,
                username: 'Player One',
                avatar: 'discord-hash',
                discordId: 'discord-id',
                customAvatarUrl: '/avatars/player-one.png',
                characters: [{ gameId: 42, name: 'Main', avatarUrl: 'character.png' }],
            }],
        }));
    });
});

describe('EventDetailTopbar — Invite uses the themed primary (ROK-2340)', () => {
    it('renders the member Invite button with the Button primary variant, not the retired violet .btn-primary', () => {
        renderTopbar({ canManageRoster: false });
        const invite = screen.getByRole('button', { name: 'Invite' });
        expect(invite.className, 'Invite should paint the themed emerald primary fill').toContain('bg-emerald-600');
        expect(invite.className, 'Invite still carries a retired legacy .btn class').not.toMatch(/\bbtn(-primary|-sm)?\b/);
    });
});

describe('MobileQuickInfo — open reschedule poll (ROK-2465)', () => {
    it.each([[true, 'S'], [false, 'P']])('isRescheduling=%s renders the event time in <%s>', (isRescheduling, tag) => {
        render(<MobileQuickInfo event={{ startTime: '2026-02-06T13:00:00Z' }} roster={undefined} isSignedUp={false}
            isRescheduling={isRescheduling} alphabetical={() => 0} />);
        expect(screen.getByText(/Feb 6/).tagName, 'element holding the event time').toBe(tag);
    });
});
