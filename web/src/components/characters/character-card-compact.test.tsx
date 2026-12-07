/**
 * Vitest — CharacterCardCompact (ROK-1179 follow-up to ROK-1130).
 *
 * Covers the dual-prop API for ProfessionBadges data flow:
 *   • `character` prop carries `professions` → badges render
 *   • flat legacy `professions` prop → badges render
 *   • `character.professions` wins over flat prop
 *   • null/missing → no badge DOM
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import type {
    CharacterDto,
    CharacterProfessionsDto,
} from '@raid-ledger/contract';
import { CharacterCardCompact } from './character-card-compact';
import { renderWithProviders } from '../../test/render-helpers';
import { activateWowPlugin } from '../../test/activate-wow-plugin';
import { usePluginStore } from '../../stores/plugin-store';

// Reset the plugin store after every test so a failing assertion cannot leak an active plugin.
afterEach(() => {
    usePluginStore.setState({ activeSlugs: new Set() });
});

// ROK-2407: ids 3 (retail WoW) and 9 (BG3) feed the class-icon slot's "is this a WoW game" check.
vi.mock('../../hooks/use-game-registry', () => ({
    useGameRegistry: () => ({
        games: [{ id: 7, slug: 'world-of-warcraft-forever' }, { id: 3, slug: 'world-of-warcraft' }, { id: 9, slug: 'baldurs-gate-3' }],
        isLoading: false,
        error: null,
    }),
}));

vi.mock('../../plugins/wow/lib/profession-icons', () => ({
    getProfessionIconUrl: (slug: string | null | undefined) => {
        if (slug === 'tailoring') return 'https://render.example/tailoring.jpg';
        if (slug === 'cooking') return 'https://render.example/cooking.jpg';
        if (slug === 'mining') return 'https://render.example/mining.jpg';
        return null;
    },
    professionNameToSlug: (name: string) =>
        name.toLowerCase().replace(/\s+/g, '-'),
}));

vi.mock('../../plugins/wow/lib/class-icons', () => ({
    getClassIconUrl: () => 'https://render.example/class.jpg',
}));

const PROFESSIONS_TAILORING: CharacterProfessionsDto = {
    primary: [
        { id: 197, name: 'Tailoring', slug: 'tailoring', skillLevel: 450, maxSkillLevel: 450, tiers: [] },
    ],
    secondary: [
        { id: 185, name: 'Cooking', slug: 'cooking', skillLevel: 150, maxSkillLevel: 150, tiers: [] },
    ],
    syncedAt: '2026-04-28T00:00:00.000Z',
};

const PROFESSIONS_MINING: CharacterProfessionsDto = {
    primary: [
        { id: 186, name: 'Mining', slug: 'mining', skillLevel: 200, maxSkillLevel: 300, tiers: [] },
    ],
    secondary: [],
    syncedAt: '2026-04-28T00:00:00.000Z',
};

function makeCharacter(
    overrides: Partial<CharacterDto> = {},
): CharacterDto {
    return {
        id: '00000000-0000-0000-0000-000000000001',
        userId: 1,
        gameId: 1,
        name: 'Profsync',
        realm: 'Area 52',
        class: 'Mage',
        spec: 'Frost',
        role: 'dps',
        roleOverride: null,
        effectiveRole: 'dps',
        isMain: true,
        itemLevel: 480,
        externalId: null,
        avatarUrl: null,
        renderUrl: null,
        level: 80,
        race: 'Gnome',
        faction: 'alliance',
        lastSyncedAt: '2026-04-28T00:00:00.000Z',
        profileUrl: null,
        region: 'us',
        ruleset: null,
        gameVariant: 'retail',
        equipment: null,
        talents: null,
        professions: null,
        displayOrder: 0,
        createdAt: '2026-04-28T00:00:00.000Z',
        updatedAt: '2026-04-28T00:00:00.000Z',
        ...overrides,
    };
}

describe('CharacterCardCompact — ProfessionBadges data flow', () => {
    // ROK-2359: the pills reach the core card through the WoW plugin's `character-card:professions` slot.
    beforeEach(activateWowPlugin);
    it('renders pills when `character.professions` is populated', () => {
        const character = makeCharacter({ professions: PROFESSIONS_TAILORING });
        renderWithProviders(<CharacterCardCompact character={character} />);
        expect(document.querySelector('[title="Tailoring 450/450"]')).not.toBeNull();
        expect(document.querySelector('[title="Cooking 150/150"]')).not.toBeNull();
    });

    it('renders pills when only the flat `professions` prop is set (legacy API)', () => {
        renderWithProviders(
            <CharacterCardCompact
                id="legacy-1"
                name="Legacy"
                professions={PROFESSIONS_MINING}
            />,
        );
        expect(document.querySelector('[title="Mining 200/300"]')).not.toBeNull();
    });

    it('prefers `character.professions` over the flat prop when both are passed', () => {
        const character = makeCharacter({ professions: PROFESSIONS_TAILORING });
        renderWithProviders(
            <CharacterCardCompact
                character={character}
                professions={PROFESSIONS_MINING}
            />,
        );
        expect(document.querySelector('[title="Tailoring 450/450"]')).not.toBeNull();
        expect(document.querySelector('[title="Mining 200/300"]')).toBeNull();
    });

    it('renders no profession DOM when both sources are null/missing', () => {
        const character = makeCharacter({ professions: null });
        renderWithProviders(<CharacterCardCompact character={character} />);
        expect(screen.queryByRole('img', { name: /tailoring/i })).toBeNull();
        expect(screen.queryByRole('img', { name: /cooking/i })).toBeNull();
        expect(screen.queryByRole('img', { name: /mining/i })).toBeNull();
    });
});

describe('CharacterCardCompact — ROK-1751 Forever badge from the game slug', () => {
    it('shows the Forever badge for a LedgerLink Forever character (null variant + ruleset)', () => {
        activateWowPlugin();
        renderWithProviders(<CharacterCardCompact character={makeCharacter({ gameId: 7, gameVariant: null, ruleset: null })} />);
        expect(screen.getByText('Forever')).toBeInTheDocument();
    });

    it('ROK-1747: a Forever DTO with race+gender and no avatar draws the race portrait, as CharacterCard does', () => {
        activateWowPlugin();
        renderWithProviders(<CharacterCardCompact character={makeCharacter({ gameId: 7, gameVariant: null, ruleset: null, avatarUrl: null, race: 'Night Elf', gender: 'female', class: 'Druid' })} />);
        expect(screen.getByTestId('forever-portrait'), 'gender reaches the portrait subject').toHaveAttribute('data-portrait', 'race');
    });
});

/** ROK-1761: event attendees pass flat props (no variant/ruleset) plus the event's game id. */
describe('CharacterCardCompact — Forever portrait from portraitGameId (event attendees)', () => {
    // The tile reaches core through the WoW plugin's PortraitFallback seam (the file-level afterEach deactivates it).
    beforeEach(activateWowPlugin);
    const flat = { id: 'c1', name: 'Fernwhisper', avatarUrl: null, race: 'Night Elf', className: 'Druid' };

    it('a Forever event (registry slug) shows the tile instead of the placeholder', () => {
        renderWithProviders(<CharacterCardCompact {...flat} portraitGameId={7} />);
        expect(screen.getByTestId('forever-portrait'), 'attendee card on a Forever event draws the tile').toHaveAttribute('aria-label', 'Fernwhisper');
        expect(screen.getByTestId('forever-portrait-race').textContent).toBe('NE');
    });

    it('portraitGameId drives the portrait only — no Forever badge on the name row', () => {
        activateWowPlugin();
        renderWithProviders(<CharacterCardCompact {...flat} portraitGameId={7} />);
        expect(screen.queryByText('Forever'), 'variant badge unchanged for flat-props cards').toBeNull();
    });

    it('a non-Forever game id keeps the normal avatar', () => {
        renderWithProviders(<CharacterCardCompact {...flat} portraitGameId={99} />);
        expect(screen.queryByTestId('forever-portrait')).toBeNull();
    });
});

/** ROK-2359: class icon + profession pills are WoW plugin slots, so they hide while the plugin is inactive. */
describe('CharacterCardCompact — WoW class icon / professions slots (ROK-2359)', () => {
    const character = () => makeCharacter({ gameId: 3, class: 'Mage', professions: PROFESSIONS_TAILORING });

    it('renders the class icon and the pills while the WoW plugin is active', () => {
        activateWowPlugin();
        const { container } = renderWithProviders(<CharacterCardCompact character={character()} />);
        expect(container.querySelector('img[src="https://render.example/class.jpg"]'), 'class icon via the slot').not.toBeNull();
        expect(document.querySelector('[title="Tailoring 450/450"]'), 'profession pill via the slot').not.toBeNull();
    });

    it('renders neither while the WoW plugin is inactive, but keeps the class name', () => {
        const { container } = renderWithProviders(<CharacterCardCompact character={character()} />);
        expect(container.querySelector('img[src="https://render.example/class.jpg"]'), 'no class icon when blizzard is off').toBeNull();
        expect(document.querySelector('[title="Tailoring 450/450"]'), 'no profession pill when blizzard is off').toBeNull();
        expect(screen.getByText('Mage')).toBeInTheDocument();
    });
});

/** ROK-2407: the class-icon slot renders only when the card's game is a WoW game. */
describe('CharacterCardCompact — class icon only for a WoW game (ROK-2407)', () => {
    beforeEach(activateWowPlugin);
    const classIcon = (c: HTMLElement) => c.querySelector('img[src="https://render.example/class.jpg"]');
    const flat = { id: 'c2', name: 'Shadowheart', avatarUrl: null, className: 'Paladin' };

    it('a non-WoW character whose class shares a WoW name gets no icon, but keeps the class name', () => {
        const { container } = renderWithProviders(<CharacterCardCompact character={makeCharacter({ gameId: 9, gameVariant: null, class: 'Paladin' })} />);
        expect(classIcon(container), 'BG3 Paladin has no WoW class icon').toBeNull();
        expect(screen.getByText('Paladin')).toBeInTheDocument();
    });

    it('a flat-props attendee card on a WoW event shows the icon (game from portraitGameId)', () => {
        const { container } = renderWithProviders(<CharacterCardCompact {...flat} portraitGameId={3} />);
        expect(classIcon(container), 'icon for the WoW event').not.toBeNull();
    });

    it('a flat-props attendee card on a non-WoW event, or with no game, shows no icon', () => {
        const { container } = renderWithProviders(<CharacterCardCompact {...flat} portraitGameId={9} />);
        expect(classIcon(container), 'BG3 event').toBeNull();
        const { container: noGame } = renderWithProviders(<CharacterCardCompact {...flat} />);
        expect(classIcon(noGame), 'no game id').toBeNull();
    });
});
