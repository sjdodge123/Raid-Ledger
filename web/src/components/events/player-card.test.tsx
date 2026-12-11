import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { PlayerCard } from './player-card';
import { formatRole } from '../../lib/role-colors';
import type { RosterAssignmentResponse } from '@raid-ledger/contract';
import { at } from '../../test/defined';
import { renderWithProviders } from '../../test/render-helpers';
import { activateWowPlugin } from '../../test/activate-wow-plugin';
import { usePluginStore } from '../../stores/plugin-store';
import { API_BASE_URL } from '../../lib/config';

// ROK-2407: ids 3 (retail WoW) and 9 (BG3) feed the class-icon slot's "is this a WoW game" check.
vi.mock('../../hooks/use-game-registry', () => ({
    useGameRegistry: () => ({
        games: [{ id: 7, slug: 'world-of-warcraft-forever' }, { id: 3, slug: 'world-of-warcraft' }, { id: 9, slug: 'baldurs-gate-3' }],
        isLoading: false,
        error: null,
    }),
}));
import type { ViewerRosterAssignment } from '../../lib/api/viewer-event-schemas';

/** Create a minimal RosterAssignmentResponse for testing. */
function createMockPlayer(
    overrides: Partial<RosterAssignmentResponse> = {},
): RosterAssignmentResponse {
    return {
        id: 1,
        signupId: 1,
        userId: 10,
        discordId: '123456789',
        username: 'TestPlayer',
        avatar: null,
        customAvatarUrl: null,
        slot: null,
        position: 1,
        isOverride: false,
        character: null,
        preferredRoles: null,
        ...overrides,
    };
}

/** Wrap component in MemoryRouter for Link support. */
function renderCard(props: Parameters<typeof PlayerCard>[0]) {
    return render(
        <MemoryRouter>
            <PlayerCard {...props} />
        </MemoryRouter>,
    );
}

describe('PlayerCard — FlexibilityBadges', () => {
    it('renders role icons when preferredRoles has exactly 1 role (AC-1)', () => {
        const player = createMockPlayer({ preferredRoles: ['tank'] });
        renderCard({ player });
        expect(screen.getByAltText('tank')).toBeInTheDocument();
    });

    it('renders role icons when preferredRoles has 2+ roles (AC-2)', () => {
        const player = createMockPlayer({
            preferredRoles: ['tank', 'healer'],
        });
        renderCard({ player });
        expect(screen.getByAltText('tank')).toBeInTheDocument();
        expect(screen.getByAltText('healer')).toBeInTheDocument();
    });

    it('renders all three role icons for triple-flex (AC-2)', () => {
        const player = createMockPlayer({
            preferredRoles: ['tank', 'healer', 'dps'],
        });
        renderCard({ player });
        expect(screen.getByAltText('tank')).toBeInTheDocument();
        expect(screen.getByAltText('healer')).toBeInTheDocument();
        expect(screen.getByAltText('dps')).toBeInTheDocument();
    });

    it('does not render role icons when preferredRoles is null (AC-4)', () => {
        const player = createMockPlayer({ preferredRoles: null });
        renderCard({ player });
        expect(screen.queryByAltText('tank')).not.toBeInTheDocument();
        expect(screen.queryByAltText('healer')).not.toBeInTheDocument();
        expect(screen.queryByAltText('dps')).not.toBeInTheDocument();
    });

    it('does not render role icons when preferredRoles is empty (AC-4)', () => {
        const player = createMockPlayer({ preferredRoles: [] });
        renderCard({ player });
        expect(screen.queryByAltText('tank')).not.toBeInTheDocument();
        expect(screen.queryByAltText('healer')).not.toBeInTheDocument();
        expect(screen.queryByAltText('dps')).not.toBeInTheDocument();
    });
});

describe('PlayerCard — FlexibilityBadges boundary inputs', () => {
    it('does not render role icons when preferredRoles is undefined (AC-4)', () => {
        // The field is typed as string[] | null, but undefined is a runtime possibility
        // from API responses that omit the field entirely.
        const player = createMockPlayer({ preferredRoles: undefined as unknown as null });
        renderCard({ player });
        expect(screen.queryByAltText('tank')).not.toBeInTheDocument();
        expect(screen.queryByAltText('healer')).not.toBeInTheDocument();
        expect(screen.queryByAltText('dps')).not.toBeInTheDocument();
    });

    it('renders two icons for duplicate roles without key collision', () => {
        const player = createMockPlayer({ preferredRoles: ['tank', 'tank'] });
        renderCard({ player });
        const icons = screen.getAllByAltText('tank');
        expect(icons).toHaveLength(2);
    });

    it('does not render a role icon for an unrecognized role string', () => {
        const player = createMockPlayer({ preferredRoles: ['support'] as unknown as RosterAssignmentResponse['preferredRoles'] });
        renderCard({ player });
        expect(screen.queryByAltText('support')).not.toBeInTheDocument();
    });

    it('renders only recognized role icons when mixed with unknown roles', () => {
        const player = createMockPlayer({ preferredRoles: ['tank', 'support'] as unknown as RosterAssignmentResponse['preferredRoles'] });
        renderCard({ player });
        expect(screen.getByAltText('tank')).toBeInTheDocument();
        expect(screen.queryByAltText('support')).not.toBeInTheDocument();
    });

    it('role icons render correctly for each known role in isolation', () => {
        const roles = ['tank', 'healer', 'dps'] as const;
        for (const role of roles) {
            const player = createMockPlayer({ preferredRoles: [role] });
            const { unmount } = renderCard({ player });
            expect(screen.getByAltText(role)).toBeInTheDocument();
            unmount();
        }
    });
});

describe('PlayerCard — FlexibilityBadges tooltip & coexistence', () => {
    it('FlexibilityBadges tooltip text lists formatted role names for single role (AC-1)', () => {
        const player = createMockPlayer({ preferredRoles: ['tank'] });
        const { container } = renderCard({ player });
        const badge = container.querySelector('[title^="Prefers:"]');
        expect(badge).toBeInTheDocument();
        expect(badge).toHaveAttribute('title', `Prefers: ${formatRole('tank')}`);
    });

    it('FlexibilityBadges tooltip text lists all formatted role names for multiple roles (AC-2)', () => {
        const player = createMockPlayer({ preferredRoles: ['tank', 'healer'] });
        const { container } = renderCard({ player });
        const badge = container.querySelector('[title^="Prefers:"]');
        expect(badge).toBeInTheDocument();
        expect(badge).toHaveAttribute(
            'title',
            `Prefers: ${formatRole('tank')}, ${formatRole('healer')}`,
        );
    });

    it('no FlexibilityBadges tooltip rendered when preferredRoles is null', () => {
        const player = createMockPlayer({ preferredRoles: null });
        const { container } = renderCard({ player });
        expect(container.querySelector('[title^="Prefers:"]')).not.toBeInTheDocument();
    });

    it('tentative badge and role icons coexist when signup is tentative with preferredRoles', () => {
        const player = createMockPlayer({
            signupStatus: 'tentative',
            preferredRoles: ['healer'],
        });
        renderCard({ player });
        expect(screen.getByTitle('Tentative \u2014 may not attend')).toBeInTheDocument();
        expect(screen.getByAltText('healer')).toBeInTheDocument();
    });
});

describe('PlayerCard — running-late badge (ROK-1379 follow-up)', () => {
    it('renders the ⏰ badge when the player is running late', () => {
        const player = createMockPlayer({ runningLate: true });
        renderCard({ player });
        expect(screen.getByTitle('Running late')).toBeInTheDocument();
    });

    it('shows minutes in the tooltip and badge when lateMinutes is set', () => {
        const player = createMockPlayer({ runningLate: true, lateMinutes: 15 });
        renderCard({ player });
        expect(screen.getByTitle('Running late (+15 min)')).toHaveTextContent('+15m');
    });

    it('does not render the badge when runningLate is absent', () => {
        renderCard({ player: createMockPlayer() });
        expect(screen.queryByTitle(/Running late/)).not.toBeInTheDocument();
    });

    it('running-late and tentative badges coexist', () => {
        const player = createMockPlayer({ runningLate: true, signupStatus: 'tentative' });
        renderCard({ player });
        expect(screen.getByTitle('Tentative — may not attend')).toBeInTheDocument();
        expect(screen.getByTitle('Running late')).toBeInTheDocument();
    });
});

describe('PlayerCard — series marker (ROK-1728 AC7)', () => {
    it('renders the labelled Series badge when the player is in the series', () => {
        renderCard({ player: createMockPlayer({ inSeries: true }) });
        const badge = screen.getByTestId('series-badge');
        expect(badge).toHaveAttribute('title', 'Signed up for the series');
        expect(badge).toHaveTextContent('Series');
    });

    it('renders no Series badge when inSeries is false or absent', () => {
        renderCard({ player: createMockPlayer({ inSeries: false }) });
        renderCard({ player: createMockPlayer({ id: 2, signupId: 2 }) });
        expect(screen.queryByTestId('series-badge')).not.toBeInTheDocument();
    });

    it('is raised above the stretched action under raiseControls, and untouched otherwise', () => {
        const raised = renderCard({ player: createMockPlayer({ inSeries: true }), raiseControls: true });
        expect(raised.getByTestId('series-badge')).toHaveClass('relative', 'cursor-default');
        raised.unmount();
        renderCard({ player: createMockPlayer({ inSeries: true }) });
        expect(screen.getByTestId('series-badge')).not.toHaveClass('relative');
    });
});

function ProfileProbe() {
    const location = useLocation();
    return (
        <>
            <div data-testid="probe-path">{location.pathname}</div>
            <div data-testid="probe-state">{JSON.stringify(location.state ?? null)}</div>
        </>
    );
}

/** Render the card on a route, click its name link, and return where it landed. */
function followNameLink(player: ViewerRosterAssignment, href: string) {
    const { container } = render(
        <MemoryRouter initialEntries={['/events/1']}>
            <Routes>
                <Route path="/events/1" element={<PlayerCard player={player} />} />
                <Route path="/users/:id" element={<ProfileProbe />} />
            </Routes>
        </MemoryRouter>,
    );
    const links = container.querySelectorAll(`a[href="${href}"]`);
    expect(links, `the player name must link to ${href}`).toHaveLength(1);
    fireEvent.click(at(links, 0));
    return {
        path: screen.getByTestId('probe-path').textContent,
        state: JSON.parse(screen.getByTestId('probe-state').textContent ?? 'null') as unknown,
    };
}

// ROK-1694 Option B (operator ruling 2026-09-27): slot cards keep ROK-381's guest-profile link.
describe('PlayerCard — profile link (ROK-381 guest profile, ROK-1694)', () => {
    it('an account-less Discord signup (userId 0) links to the ROK-381 guest profile with guest state', () => {
        const player = createMockPlayer({ userId: 0, username: 'DiscordGuy', discordId: '999', avatar: null });
        expect(followNameLink(player, '/users/0')).toEqual({
            path: '/users/0',
            state: { guest: true, username: 'DiscordGuy', discordId: '999', avatarHash: null },
        });
    });

    it('a member links to /users/<id> with no guest state', () => {
        expect(followNameLink(createMockPlayer(), '/users/10')).toEqual({ path: '/users/10', state: null });
    });
});

// TDB:1949 — PlayerCard owns no card action; an ancestor (RosterSlot) owns the stretched button.
describe('PlayerCard — non-clickable rendering (TDB:1949)', () => {
    it('renders no card action and raises nothing', () => {
        const { container } = renderCard({ player: createMockPlayer(), onRemove: vi.fn() });
        expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Remove TestPlayer from slot']);
        expect(container.querySelector('.relative'), 'non-clickable cards keep their original classes').toBeNull();
        expect(container.firstElementChild).toHaveClass('transition-all');
    });
});

/** Every titled, non-interactive decoration: tentative, running late, preferred roles, character line. */
function badgedPlayer() {
    return createMockPlayer({
        signupStatus: 'tentative', runningLate: true, lateMinutes: 10, preferredRoles: ['tank', 'healer'],
        character: { id: '00000000-0000-4000-8000-000000000001', name: 'Thrall', className: 'Shaman', role: 'dps', avatarUrl: null },
    });
}

// Titled badges rise above the stretched action so their tooltip shows on hover; they take no click, so
// they drop the frame's pointer cursor. A click landing exactly on a badge does not fire the card action.
describe('PlayerCard — titled badges above the stretched action (TDB:1949)', () => {
    it('raiseControls (an ancestor owns the action, e.g. RosterSlot): link, Remove and badges are raised', () => {
        const { container } = renderCard({ player: badgedPlayer(), onRemove: vi.fn(), raiseControls: true });
        expect(container.querySelectorAll('[title]:not(a):not(button)').length).toBe(4);
        const unraised = [...container.querySelectorAll('[title]')].filter((el) => !el.classList.contains('relative'));
        expect(unraised.map((el) => el.getAttribute('title')), 'titled elements left under an ancestor action').toEqual([]);
        expect(container.firstElementChild, 'the card itself owns no action').not.toHaveClass('relative');
        const pointerBadges = [...container.querySelectorAll('[title]:not(a):not(button)')].filter((el) => !el.classList.contains('cursor-default'));
        expect(pointerBadges.map((el) => el.getAttribute('title')), 'raised badges take no click, so they must not inherit the pointer cursor').toEqual([]);
    });

    it('the raised character line hugs its text so the card action keeps the rest of the row', () => {
        const { container } = renderCard({ player: badgedPlayer(), raiseControls: true });
        expect(container.querySelector('p[title]')).toHaveClass('relative', 'w-fit', 'max-w-full');
    });

    it('a non-clickable card with every badge raises nothing (identical to main)', () => {
        const { container } = renderCard({ player: badgedPlayer(), onRemove: vi.fn() });
        expect(container.querySelector('.relative, .w-fit, .cursor-default'), 'non-clickable cards keep their original classes').toBeNull();
    });
});

/** ROK-1629: anonymous viewers get no discordId and a server-built avatar URL. */
function publicPlayer(overrides: Partial<RosterAssignmentResponse> = {}): ViewerRosterAssignment {
    const { discordId, ...rest } = createMockPlayer(overrides);
    expect(discordId, 'fixture sanity: the member mock carries a discordId to strip').toBeTruthy();
    return rest;
}
const SERVER_AVATAR = 'https://cdn.discordapp.com/avatars/111/abc.png';

describe('PlayerCard — public roster payload without discordId (ROK-1629)', () => {
    it('renders the server-built avatar URL', () => {
        const { container } = renderCard({ player: publicPlayer({ avatar: SERVER_AVATAR }) });
        expect(
            container.querySelector(`img[src="${SERVER_AVATAR}"]`),
            'the server-built avatar must render with no discordId',
        ).not.toBeNull();
    });

    it('an anonymous Discord signup still links to the guest profile, carrying the avatar URL', () => {
        const player = publicPlayer({ userId: 0, username: 'DiscordGuy', avatar: SERVER_AVATAR });
        expect(followNameLink(player, '/users/0')).toEqual({
            path: '/users/0',
            state: { guest: true, username: 'DiscordGuy', discordId: '', avatarHash: SERVER_AVATAR },
        });
    });
});

/** ROK-1761: a WoW: Forever character with no render shows the portrait tile in the roster row. */
describe('PlayerCard — Forever fallback portrait (ROK-1761)', () => {
    // The tile reaches core through the WoW plugin's PortraitFallback seam, so the plugin must be registered + active.
    beforeEach(activateWowPlugin);
    afterEach(() => usePluginStore.setState({ activeSlugs: new Set() }));
    const foreverChar = { id: '00000000-0000-4000-8000-0000000000aa', name: 'Fernwhisper', className: 'Druid', role: 'healer', avatarUrl: null, race: 'Night Elf', ruleset: 'normal', gameVariant: null };

    it.each([['compact', 'w-8'], ['default', 'w-10']] as const)('a Forever roster row (%s) shows the tile with the race initials, not the user avatar', (size, box) => {
        const { container } = renderCard({ player: createMockPlayer({ character: foreverChar }), size });
        const tile = screen.getByTestId('forever-portrait');
        expect(tile, 'tile labelled with the character name').toHaveAttribute('aria-label', 'Fernwhisper');
        expect(tile, `${size} card keeps its avatar box`).toHaveClass(box);
        expect(screen.getByTestId('forever-portrait-race').textContent).toBe('NE');
        expect(container.querySelectorAll('[data-testid="forever-portrait"]').length, 'exactly one avatar slot').toBe(1);
    });

    it('a non-Forever roster row is unchanged — no tile', () => {
        renderCard({ player: createMockPlayer({ character: { ...foreverChar, ruleset: null, gameVariant: 'classic_era' } }) });
        expect(screen.queryByTestId('forever-portrait'), 'classic character keeps the user avatar').toBeNull();
    });

    it('a Forever character WITH a render keeps its render', () => {
        const avatarUrl = 'https://render.example/fern.png';
        const { container } = renderCard({ player: createMockPlayer({ character: { ...foreverChar, avatarUrl } }) });
        expect(screen.queryByTestId('forever-portrait')).toBeNull();
        expect(container.querySelector(`img[src="${avatarUrl}"]`), 'character render shown').not.toBeNull();
    });

    it("a LedgerLink Forever character (variant + ruleset null) resolves the tile from its own gameId", () => {
        const ledgerLink = { ...foreverChar, ruleset: null, gameVariant: null, gameId: 7 };
        renderWithProviders(<PlayerCard player={createMockPlayer({ character: ledgerLink })} />);
        expect(screen.queryByTestId('forever-portrait'), 'roster row draws the tile from the character game id').not.toBeNull();
    });
});

/** ROK-2359: the class icon is the WoW plugin's `character-card:class-icon` slot. */
describe('PlayerCard — WoW class icon slot (ROK-2359)', () => {
    afterEach(() => usePluginStore.setState({ activeSlugs: new Set() }));
    const shaman = { id: '00000000-0000-4000-8000-0000000000bb', name: 'Thrall', className: 'Shaman', role: 'dps', avatarUrl: null, gameId: 3 };

    it('shows the class icon on the character line while the WoW plugin is active', () => {
        activateWowPlugin();
        const { container } = renderWithProviders(<PlayerCard player={createMockPlayer({ character: shaman })} />);
        expect(container.querySelector('img[src$="classicon_shaman.jpg"]'), 'class icon via the slot').not.toBeNull();
    });

    it('hides the class icon while the WoW plugin is inactive, keeping the class text', () => {
        const { container } = renderCard({ player: createMockPlayer({ character: shaman }) });
        expect(container.querySelector('img[src$="classicon_shaman.jpg"]'), 'no class icon when blizzard is off').toBeNull();
        expect(screen.getByText('Thrall \u2022 Shaman')).toBeInTheDocument();
    });
});

/** ROK-2407: the slot gets the roster character's own gameId and renders only for a WoW game. */
describe('PlayerCard — class icon only for a WoW game (ROK-2407)', () => {
    beforeEach(activateWowPlugin);
    afterEach(() => usePluginStore.setState({ activeSlugs: new Set() }));
    const paladin = { id: '00000000-0000-4000-8000-0000000000cc', name: 'Shadowheart', className: 'Paladin', role: 'healer', avatarUrl: null };

    it('a WoW character shows the icon', () => {
        const { container } = renderWithProviders(<PlayerCard player={createMockPlayer({ character: { ...paladin, gameId: 3 } })} />);
        expect(container.querySelector('img[src$="classicon_paladin.jpg"]'), 'WoW Paladin icon').not.toBeNull();
    });

    it('a non-WoW character whose class shares a WoW name shows no icon, but keeps the class text', () => {
        const { container } = renderWithProviders(<PlayerCard player={createMockPlayer({ character: { ...paladin, gameId: 9 } })} />);
        expect(container.querySelector('img[src$="classicon_paladin.jpg"]'), 'BG3 Paladin has no WoW icon').toBeNull();
        expect(screen.getByText('Shadowheart \u2022 Paladin')).toBeInTheDocument();
    });

    it('a character with no gameId shows no icon', () => {
        const { container } = renderWithProviders(<PlayerCard player={createMockPlayer({ character: paladin })} />);
        expect(container.querySelector('img[src$="classicon_paladin.jpg"]'), 'missing game renders nothing').toBeNull();
    });
});

describe('PlayerCard — signed Discord avatar (ROK-2420)', () => {
    it('draws the signed proxy URL for a player with no Discord avatar hash', () => {
        const proxy = '/discord-avatars/u/10/3?size=64&sig=abc';
        const { container } = renderCard({ player: createMockPlayer({ avatar: null, discordAvatarUrl: proxy, discordLinked: true }) });
        expect(container.querySelector(`img[src="${API_BASE_URL}${proxy}"]`), `no <img> with the signed proxy src ${API_BASE_URL}${proxy}`).not.toBeNull();
    });
});
