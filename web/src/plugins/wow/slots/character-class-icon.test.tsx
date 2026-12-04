import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render-helpers';
import { CharacterClassIcon } from './character-class-icon';

// ROK-2407: the slot decides "is this a WoW game" from the registry slug of the card's gameId.
vi.mock('../../../hooks/use-game-registry', () => ({
    useGameRegistry: () => ({
        games: [
            { id: 1, slug: 'world-of-warcraft' },
            { id: 7, slug: 'world-of-warcraft-forever' },
            { id: 8, slug: 'world-of-warcraft-cataclysm-classic' },
            { id: 9, slug: 'baldurs-gate-3' },
        ],
        isLoading: false,
        error: null,
    }),
}));

describe('CharacterClassIcon slot (ROK-2359)', () => {
    it('renders the class icon with the card-supplied classes', () => {
        const { container } = renderWithProviders(<CharacterClassIcon characterClass="Warrior" iconClassName="w-3.5 h-3.5 rounded-sm" gameId={1} />);
        const img = container.querySelector('img');
        expect(img?.getAttribute('src')).toMatch(/classicon_warrior\.jpg$/);
        expect(img?.getAttribute('class')).toBe('w-3.5 h-3.5 rounded-sm');
        expect(img?.getAttribute('alt')).toBe('');
    });

    it('renders nothing for an unknown or missing class', () => {
        expect(renderWithProviders(<CharacterClassIcon characterClass="Bard" gameId={1} />).container).toBeEmptyDOMElement();
        expect(renderWithProviders(<CharacterClassIcon characterClass={null} gameId={1} />).container).toBeEmptyDOMElement();
    });
});

describe('CharacterClassIcon slot — only for WoW games (ROK-2407)', () => {
    it('renders the icon for a WoW: Forever character', () => {
        const { container } = renderWithProviders(<CharacterClassIcon characterClass="Paladin" gameId={7} />);
        expect(container.querySelector('img')?.getAttribute('src'), 'Forever is a WoW game').toMatch(/classicon_paladin\.jpg$/);
    });

    it('renders the icon for a Classic game with no Blizzard variant (Cata Classic)', () => {
        const { container } = renderWithProviders(<CharacterClassIcon characterClass="Paladin" gameId={8} />);
        expect(container.querySelector('img')?.getAttribute('src'), 'Cata Classic is a WoW game').toMatch(/classicon_paladin\.jpg$/);
    });

    it('renders nothing for a non-WoW game whose class shares a WoW name', () => {
        const { container } = renderWithProviders(<CharacterClassIcon characterClass="Paladin" gameId={9} />);
        expect(container, 'a BG3 Paladin gets no WoW icon').toBeEmptyDOMElement();
    });

    it('renders nothing for a game id the registry does not know', () => {
        expect(renderWithProviders(<CharacterClassIcon characterClass="Paladin" gameId={404} />).container).toBeEmptyDOMElement();
    });

    it('renders nothing when the card passes no game', () => {
        expect(renderWithProviders(<CharacterClassIcon characterClass="Paladin" />).container, 'missing gameId').toBeEmptyDOMElement();
        expect(renderWithProviders(<CharacterClassIcon characterClass="Paladin" gameId={null} />).container, 'null gameId').toBeEmptyDOMElement();
    });

    it('renders nothing without a QueryClient to resolve the game', () => {
        expect(render(<CharacterClassIcon characterClass="Paladin" gameId={1} />).container).toBeEmptyDOMElement();
    });
});
