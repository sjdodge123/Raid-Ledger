import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { CharacterCard } from './CharacterCard';
import * as useCharacterMutationsHook from '../../hooks/use-character-mutations';
import type { CharacterDto } from '@raid-ledger/contract';
import { at } from '../../test/defined';

// Mock the plugins module so PluginSlot renders nothing visible; the badge
// slot exposes the gameId it received (ROK-1751) as a data attribute.
vi.mock('../../plugins', () => ({
    PluginSlot: ({ name, context }: { name: string; context?: { gameId?: number | null } }) =>
        name === 'character-card:badges' ? <span data-testid="badge-slot" data-game-id={String(context?.gameId)} /> : null,
}));

const createMockCharacter = (overrides: Partial<CharacterDto> = {}): CharacterDto => ({
    id: 'char-uuid-1',
    userId: 1,
    gameId: 1,
    name: 'Arthas',
    realm: 'Frostmourne',
    class: 'Death Knight',
    spec: 'Unholy',
    role: 'dps',
    roleOverride: null,
    effectiveRole: 'dps',
    isMain: false,
    itemLevel: 450,
    externalId: null,
    avatarUrl: null,
    renderUrl: null,
    level: 80,
    race: 'Human',
    faction: 'alliance',
    lastSyncedAt: null,
    profileUrl: null,
    region: 'us',
    ruleset: null,
    gameVariant: 'retail',
    equipment: null,
    talents: null,
    professions: null,
    displayOrder: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
});

const renderWithRouter = (ui: React.ReactElement) => {
    return render(<BrowserRouter>{ui}</BrowserRouter>);
};

describe('CharacterCard', () => {
    const mockDeleteMutate = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(useCharacterMutationsHook, 'useDeleteCharacter').mockReturnValue({
            mutate: mockDeleteMutate,
            isPending: false,
        } as unknown as ReturnType<typeof useCharacterMutationsHook.useDeleteCharacter>);
    });

    function mobileActionsPanelGroup1() {
it('renders a kebab menu button for mobile', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter()} onEdit={vi.fn()} />
            );
            const kebabBtn = screen.getByLabelText('Character actions');
            expect(kebabBtn).toBeInTheDocument();
        });

it('opens accordion actions panel when kebab button is clicked', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter()} onEdit={vi.fn()} />
            );
            const kebabBtn = screen.getByLabelText('Character actions');
            fireEvent.click(kebabBtn);
            // Accordion panel should appear with Edit and Delete actions
            const panel = screen.getByTestId('mobile-actions-panel');
            expect(panel).toBeInTheDocument();
        });

    }

    function mobileActionsPanelGroup2() {
it('closes accordion panel when kebab button is toggled again', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter()} onEdit={vi.fn()} />
            );
            const kebabBtn = screen.getByLabelText('Character actions');
            fireEvent.click(kebabBtn);
            // Panel should be open
            expect(screen.getByTestId('mobile-actions-panel')).toBeInTheDocument();
            // Toggle closed
            fireEvent.click(kebabBtn);
            expect(screen.queryByTestId('mobile-actions-panel')).not.toBeInTheDocument();
        });

    }

    function mobileActionsPanelGroup3() {
it('mobile panel Edit calls onEdit and closes panel', () => {
            const onEdit = vi.fn();
            const character = createMockCharacter();
            renderWithRouter(
                <CharacterCard character={character} onEdit={onEdit} />
            );
            // Open panel
            fireEvent.click(screen.getByLabelText('Character actions'));
            const panel = screen.getByTestId('mobile-actions-panel');
            const menuItems = panel.querySelectorAll('button');
            fireEvent.click(at(menuItems, 0)); // Edit
            expect(onEdit).toHaveBeenCalledWith(character);
            // Panel should be closed
            expect(screen.queryByTestId('mobile-actions-panel')).not.toBeInTheDocument();
        });

    }

    function mobileActionsPanelGroup4() {
it('mobile panel Delete calls handleDelete and closes panel', async () => {
            const character = createMockCharacter({ id: 'char-mobile-del' });
            renderWithRouter(
                <CharacterCard character={character} onEdit={vi.fn()} />
            );
            // Open panel
            fireEvent.click(screen.getByLabelText('Character actions'));
            const panel = screen.getByTestId('mobile-actions-panel');
            const menuItems = panel.querySelectorAll('button');
            fireEvent.click(at(menuItems, 1)); // Delete
            fireEvent.click(await screen.findByTestId('confirm-dialog-confirm'));
            await waitFor(() => expect(mockDeleteMutate).toHaveBeenCalledWith('char-mobile-del'));
            // Panel should be closed
            expect(screen.queryByTestId('mobile-actions-panel')).not.toBeInTheDocument();
        });

    }

    describe('Mobile actions panel', () => {
        mobileActionsPanelGroup1();
        mobileActionsPanelGroup2();
        mobileActionsPanelGroup3();
        mobileActionsPanelGroup4();
    });

    function characterDisplayGroup1() {
it('renders character name', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ name: 'Thrall' })} onEdit={vi.fn()} />
            );
            expect(screen.getByText('Thrall')).toBeInTheDocument();
        });

it('links character name to detail page', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ id: 'char-abc', name: 'Jaina' })} onEdit={vi.fn()} />
            );
            const link = screen.getByRole('link');
            expect(link).toHaveAttribute('href', '/characters/char-abc');
        });

it('renders faction badge for alliance character', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ faction: 'alliance' })} onEdit={vi.fn()} />
            );
            expect(screen.getByText('Alliance')).toBeInTheDocument();
        });

    }

    function characterDisplayGroup2() {
it('renders faction badge for horde character', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ faction: 'horde' })} onEdit={vi.fn()} />
            );
            expect(screen.getByText('Horde')).toBeInTheDocument();
        });

it('renders level when provided', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ level: 70 })} onEdit={vi.fn()} />
            );
            expect(screen.getByText('Lv.70')).toBeInTheDocument();
        });

it('renders class and spec', () => {
            renderWithRouter(
                <CharacterCard
                    character={createMockCharacter({ class: 'Paladin', spec: 'Holy' })}
                    onEdit={vi.fn()}
                />
            );
            expect(screen.getByText('Paladin')).toBeInTheDocument();
            expect(screen.getByText(/Holy/)).toBeInTheDocument();
        });

    }

    function characterDisplayGroup3() {
it('renders item level when provided', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ itemLevel: 500 })} onEdit={vi.fn()} />
            );
            expect(screen.getByText('500 iLvl')).toBeInTheDocument();
        });

it('renders Main badge when character isMain is true', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ isMain: true })} onEdit={vi.fn()} />
            );
            // Mobile inline badge + desktop actions badge = 2 instances
            const mainBadges = screen.getAllByText(/Main/);
            expect(mainBadges.length).toBeGreaterThanOrEqual(1);
        });

it('does not render Main badge when character isMain is false', () => {
            renderWithRouter(
                <CharacterCard character={createMockCharacter({ isMain: false })} onEdit={vi.fn()} />
            );
            expect(screen.queryByText(/Main/)).not.toBeInTheDocument();
        });

    }

    function characterDisplayGroup4() {
it('renders avatar image when avatarUrl is provided', () => {
            renderWithRouter(
                <CharacterCard
                    character={createMockCharacter({ avatarUrl: 'https://example.com/avatar.jpg', name: 'Arthas' })}
                    onEdit={vi.fn()}
                />
            );
            const img = screen.getByRole('img', { name: 'Arthas' });
            expect(img).toHaveAttribute('src', 'https://example.com/avatar.jpg');
        });

    }

    describe('Character display', () => {
        characterDisplayGroup1();
        characterDisplayGroup2();
        characterDisplayGroup3();
        characterDisplayGroup4();
    });

    function actionsGroup1() {
it('calls onEdit with character when Edit button is clicked', () => {
            const onEdit = vi.fn();
            const character = createMockCharacter({ name: 'Sylvanas' });
            renderWithRouter(<CharacterCard character={character} onEdit={onEdit} />);
            fireEvent.click(screen.getByText('Edit'));
            expect(onEdit).toHaveBeenCalledWith(character);
        });

it('calls deleteMutation.mutate when Delete is confirmed', async () => {
            const character = createMockCharacter({ id: 'char-delete-me', name: 'DeleteMe' });
            renderWithRouter(<CharacterCard character={character} onEdit={vi.fn()} />);
            fireEvent.click(screen.getByText('Delete'));
            fireEvent.click(await screen.findByTestId('confirm-dialog-confirm'));
            await waitFor(() => expect(mockDeleteMutate).toHaveBeenCalledWith('char-delete-me'));
        });

it('does not call deleteMutation.mutate when Delete is cancelled', async () => {
            const character = createMockCharacter({ name: 'KeepMe' });
            renderWithRouter(<CharacterCard character={character} onEdit={vi.fn()} />);
            fireEvent.click(screen.getByText('Delete'));
            fireEvent.click(await screen.findByTestId('confirm-dialog-cancel'));
            await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
            expect(mockDeleteMutate).not.toHaveBeenCalled();
        });

    }

    function actionsGroup2() {
it('disables Delete button when deleteMutation is pending', () => {
            vi.spyOn(useCharacterMutationsHook, 'useDeleteCharacter').mockReturnValue({
                mutate: mockDeleteMutate,
                isPending: true,
            } as unknown as ReturnType<typeof useCharacterMutationsHook.useDeleteCharacter>);
            renderWithRouter(
                <CharacterCard character={createMockCharacter()} onEdit={vi.fn()} />
            );
            expect(screen.getByText('Delete')).toBeDisabled();
        });

    }

    describe('Actions', () => {
        actionsGroup1();
        actionsGroup2();
    });
});

describe('CharacterCard — ROK-2344 focus after the phone panel Delete', () => {
    it('returns focus to the kebab when the dialog closes, since the panel Delete unmounted', async () => {
        vi.spyOn(useCharacterMutationsHook, 'useDeleteCharacter').mockReturnValue({ mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof useCharacterMutationsHook.useDeleteCharacter>);
        renderWithRouter(<CharacterCard character={createMockCharacter()} onEdit={vi.fn()} />);
        const kebab = screen.getByLabelText('Character actions');
        fireEvent.click(kebab);
        const panelDelete = at(screen.getByTestId('mobile-actions-panel').querySelectorAll('button'), 1);
        panelDelete.focus();
        fireEvent.click(panelDelete);
        fireEvent.click(await screen.findByTestId('confirm-dialog-cancel'));
        await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
        expect(document.activeElement, 'focus should land on the kebab, not <body>').toBe(kebab);
    });
});

describe('CharacterCard — ROK-1751 badge slot context', () => {
    it('passes the character gameId to the character-card:badges slot', () => {
        vi.spyOn(useCharacterMutationsHook, 'useDeleteCharacter').mockReturnValue({ mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof useCharacterMutationsHook.useDeleteCharacter>);
        render(<BrowserRouter><CharacterCard character={createMockCharacter({ gameId: 7, gameVariant: null })} onEdit={vi.fn()} /></BrowserRouter>);
        expect(screen.getByTestId('badge-slot').getAttribute('data-game-id')).toBe('7');
    });
});
