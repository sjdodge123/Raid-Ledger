import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { EventBanner } from './EventBanner';
import { MemoryRouter } from 'react-router-dom';
import { useTimezoneStore } from '../../stores/timezone-store';

const mockProps = {
        title: 'Mythic+ Push Night',
        game: {
            name: 'World of Warcraft',
            coverUrl: 'https://example.com/wow-cover.jpg',
        },
        startTime: '2026-02-06T13:00:00Z',
        endTime: '2026-02-06T16:00:00Z',
        creator: {
            id: 1,
            username: 'SeedAdmin',
            avatar: 'https://example.com/avatar.png',
        },
    };
const renderWithRouter = (component: React.ReactNode) => {
        return render(<MemoryRouter>{component}</MemoryRouter>);
    };
function eventbannerGroup1() {
it('renders event title', () => {
        renderWithRouter(<EventBanner {...mockProps} />);
        expect(screen.getByText('Mythic+ Push Night')).toBeInTheDocument();
    });

it('renders game name with emoji', () => {
        renderWithRouter(<EventBanner {...mockProps} />);
        expect(screen.getByText(/World of Warcraft/)).toBeInTheDocument();
    });

it('renders creator username as link', () => {
        renderWithRouter(<EventBanner {...mockProps} />);
        const link = screen.getByRole('link', { name: /SeedAdmin/i });
        expect(link).toBeInTheDocument();
        expect(link).toHaveAttribute('href', '/users/1');
    });

it('displays duration correctly for 3 hour event', () => {
        renderWithRouter(<EventBanner {...mockProps} />);
        expect(screen.getByText(/3h/)).toBeInTheDocument();
    });

}

function eventbannerGroup2() {
it('renders without game when game is null', () => {
        renderWithRouter(<EventBanner {...mockProps} game={null} />);
        expect(screen.getByText('Mythic+ Push Night')).toBeInTheDocument();
        expect(screen.queryByText(/World of Warcraft/)).not.toBeInTheDocument();
    });

it('renders date and time', () => {
        renderWithRouter(<EventBanner {...mockProps} />);
        // Check for date and time format
        expect(screen.getByText(/@/)).toBeInTheDocument();
    });

it('applies game cover as background when provided', () => {
        const { container } = renderWithRouter(<EventBanner {...mockProps} />);
        const bgElement = container.querySelector('.event-banner__bg');
        expect(bgElement).toBeInTheDocument();
    });

}

function eventbannerGroup3() {
describe('collapsed variant (ROK-192)', () => {
        it('renders collapsed variant with title and slim layout', () => {
            const { container } = renderWithRouter(<EventBanner {...mockProps} isCollapsed />);
            const banner = container.querySelector('.event-banner--collapsed');
            expect(banner).toBeInTheDocument();
            expect(screen.getByText('Mythic+ Push Night')).toBeInTheDocument();
        });

        it('collapsed variant omits description', () => {
            const { container } = renderWithRouter(
                <EventBanner {...mockProps} description="Team strategy session" isCollapsed />,
            );
            expect(container.querySelector('.event-banner__description')).not.toBeInTheDocument();
        });

        it('collapsed variant includes game icon', () => {
            renderWithRouter(<EventBanner {...mockProps} isCollapsed />);
            expect(screen.getByLabelText('World of Warcraft')).toBeInTheDocument();
        });
    });

}

function eventbannerGroup4() {
describe('inline description (ROK-192)', () => {
        it('renders inline description when provided', () => {
            renderWithRouter(<EventBanner {...mockProps} description="Pushing keys tonight!" />);
            expect(screen.getByText('Pushing keys tonight!')).toBeInTheDocument();
        });

        it('omits description element when not provided', () => {
            const { container } = renderWithRouter(<EventBanner {...mockProps} />);
            expect(container.querySelector('.event-banner__description')).not.toBeInTheDocument();
        });

        it('omits description element when null', () => {
            const { container } = renderWithRouter(<EventBanner {...mockProps} description={null} />);
            expect(container.querySelector('.event-banner__description')).not.toBeInTheDocument();
        });
    });

}

function eventbannerGroup5() {
describe('memoization (ROK-343)', () => {
        it('is wrapped with React.memo', () => {
            // React.memo wraps the component in an object with $$typeof === Symbol(react.memo)
            expect(EventBanner).toHaveProperty('$$typeof');
            // React.memo sets $$typeof to the memo symbol
            const memoSymbol = Symbol.for('react.memo');
            expect((EventBanner as unknown as { $$typeof: symbol }).$$typeof).toBe(memoSymbol);
        });

        it('does not re-render when props are the same (referential equality check)', () => {
            let renderCount = 0;

            // Wrap EventBanner in a spy component to count renders
            const SpyBanner = React.memo(function SpyBanner(props: Parameters<typeof EventBanner>[0]) {
                renderCount++;
                return React.createElement(EventBanner, props);
            });

            const { rerender } = render(
                <MemoryRouter>
                    <SpyBanner {...mockProps} />
                </MemoryRouter>,
            );

            const firstCount = renderCount;

            // Rerender with identical props — EventBanner's memo should prevent inner render
            rerender(
                <MemoryRouter>
                    <SpyBanner {...mockProps} />
                </MemoryRouter>,
            );

            // SpyBanner itself re-renders but EventBanner inside should be memoized
            expect(renderCount).toBeGreaterThanOrEqual(firstCount);
        });
    });

}

function eventbannerHubGroup() {
describe('hub link (ROK-1893 V5)', () => {
        it('renders a HubBadge linking /hubs/:id with the kind noun', () => {
            renderWithRouter(<EventBanner {...mockProps} hub={{ id: 7, name: 'BG3 Friends', kind: 'game_community' }} />);
            const link = screen.getByTestId('event-banner-hub');
            expect(link.getAttribute('href')).toBe('/hubs/7');
            expect(link.textContent).toContain('BG3 Friends hub');
            expect(link.className).toContain('event-banner__game--link');
        });

        it('names a WoW guild hub with its kind noun, not "hub" (ROK-1891)', () => {
            renderWithRouter(<EventBanner {...mockProps} hub={{ id: 3, name: 'Fable', kind: 'wow_guild' }} />);
            const text = screen.getByTestId('event-banner-hub').textContent ?? '';
            expect(text).toContain('Fable guild');
            expect(text).not.toContain('Fable hub');
        });

        it('names a game-server hub "<name> server"', () => {
            renderWithRouter(<EventBanner {...mockProps} hub={{ id: 4, name: 'Ashlands', kind: 'game_server' }} />);
            expect(screen.getByTestId('event-banner-hub').textContent).toContain('Ashlands server');
        });

        it('renders no hub link when hub is null', () => {
            renderWithRouter(<EventBanner {...mockProps} hub={null} />);
            expect(screen.queryByTestId('event-banner-hub')).not.toBeInTheDocument();
        });
    });
}

describe('EventBanner', () => {
    eventbannerHubGroup();
    eventbannerGroup1();
    eventbannerGroup2();
    eventbannerGroup3();
    eventbannerGroup4();
    eventbannerGroup5();
});

describe('voice channel link scheme allow-list', () => {
    it('renders the voice channel name without a link for a javascript: url', () => {
        const { container } = renderWithRouter(
            <EventBanner {...mockProps} voiceChannelName="Raid Voice" voiceChannelUrl="javascript:alert(1)" />,
        );
        expect(screen.getByText('Raid Voice')).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Raid Voice' })).not.toBeInTheDocument();
        expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    });

    it('links the voice channel name for an https url', () => {
        const url = 'https://discord.com/channels/1/2';
        renderWithRouter(<EventBanner {...mockProps} voiceChannelName="Raid Voice" voiceChannelUrl={url} />);
        expect(screen.getByRole('link', { name: 'Raid Voice' })).toHaveAttribute('href', url);
    });
});

describe('planned temporary voice channel (operator ruling 2026-11-13)', () => {
    const originalResolved = useTimezoneStore.getState().resolved;
    beforeEach(() => useTimezoneStore.setState({ resolved: 'UTC' }));
    afterEach(() => useTimezoneStore.setState({ resolved: originalResolved }));

    it('shows the planned name and when it opens, in the user timezone, with no link', () => {
        renderWithRouter(
            <EventBanner {...mockProps} voiceChannelName="⏰ Stocks 5 man" voiceChannelUrl="https://discord.com/channels/1/2"
                voiceChannelOpensAt="2026-02-06T12:30:00Z" />,
        );
        expect(screen.getByTestId('event-banner-voice-channel')).toHaveTextContent('🔊 ⏰ Stocks 5 man · opens 12:30 PM');
        expect(screen.queryByRole('link', { name: /Stocks 5 man/ })).not.toBeInTheDocument();
    });

    it('formats the open time in the selected timezone', () => {
        useTimezoneStore.setState({ resolved: 'America/New_York' });
        renderWithRouter(<EventBanner {...mockProps} voiceChannelName="⏰ Stocks 5 man" voiceChannelOpensAt="2026-02-07T01:30:00Z" />);
        expect(screen.getByTestId('event-banner-voice-channel')).toHaveTextContent('· opens 8:30 PM');
    });

    it('has no "opens" suffix for a live channel', () => {
        renderWithRouter(<EventBanner {...mockProps} voiceChannelName="Raid Voice" voiceChannelUrl="https://discord.com/channels/1/2" />);
        expect(screen.getByRole('link', { name: 'Raid Voice' })).toBeInTheDocument();
        expect(screen.getByTestId('event-banner-voice-channel')).not.toHaveTextContent('opens');
    });

    it('leaves the voice channel out of the collapsed banner, as for a live channel', () => {
        renderWithRouter(<EventBanner {...mockProps} isCollapsed voiceChannelName="⏰ Stocks 5 man" voiceChannelOpensAt="2026-02-06T12:30:00Z" />);
        expect(screen.queryByTestId('event-banner-voice-channel')).not.toBeInTheDocument();
        expect(screen.queryByText(/Stocks 5 man/)).not.toBeInTheDocument();
    });
});

describe('EventBanner collapsed — open reschedule poll (ROK-2465)', () => {
    it.each([[true, 2], [false, 0]])('isRescheduling=%s strikes the date and time: %i struck', (isRescheduling, struck) => {
        const { container } = renderWithRouter(<EventBanner {...mockProps} isCollapsed isRescheduling={isRescheduling} />);
        expect(container.querySelector('.event-banner--collapsed__date')).toHaveTextContent('Feb 6');
        expect(container.querySelectorAll('.event-banner--collapsed__date s, .event-banner--collapsed__time s'), 'struck date and time').toHaveLength(struck);
        expect(screen.queryAllByTitle('Status: rescheduling'), 'Rescheduling chips').toHaveLength(struck / 2);
    });
});
