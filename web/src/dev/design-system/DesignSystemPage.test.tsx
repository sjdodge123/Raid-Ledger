/**
 * ROK-1539 — the design-system reference page must mount and must keep every
 * section. A section silently disappearing is how a reference page rots into
 * a lie, so each heading is asserted by name.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render-helpers';
import { DesignSystemPage } from './DesignSystemPage';
import { THEME_REGISTRY } from '../../stores/theme-registry';
import { useThemeStore } from '../../stores/theme-store';
import { GROUP_FILL, GROUP_GRADIENT } from '../../components/features/game-time/phone/week-strip.fills';
import { paintsAbove, overlayLayer } from '../../test/paint-order';

/** Answers `min-width` / `max-width` queries as a viewport `width` px wide (others false); returns the restore. */
function withViewportWidth(width: number): () => void {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => {
        const min = /min-width:\s*(\d+)px/.exec(query);
        const max = /max-width:\s*(\d+)px/.exec(query);
        const matches = Boolean(min || max) && (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
        return {
            matches, media: query, onchange: null, addListener: () => {}, removeListener: () => {},
            addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
        };
    }) as unknown as typeof window.matchMedia;
    return () => { window.matchMedia = original; };
}

const mockUseSystemStatus = vi.fn();
vi.mock('../../hooks/use-system-status', () => ({
    useSystemStatus: () => mockUseSystemStatus(),
}));

/** Render the page and wait for the Forms grid's lazy tail (pickers, recipes, markdown — forms-lazy-demos.tsx). */
async function renderWithFormsTail(): Promise<void> {
    renderWithProviders(<DesignSystemPage />);
    await within(screen.getByTestId('ds-forms')).findByRole('radiogroup', { name: 'Filter by theme' });
}

function demoMode(enabled: boolean): void {
    mockUseSystemStatus.mockReturnValue({ data: { demoMode: enabled }, isLoading: false });
}

/**
 * Load the lazy sample chunks (ROK-1893 P4) before any test waits on them. On a
 * loaded CI coverage shard their cold import took >5s and was billed to whichever
 * heading case first awaited the boundary (PR #1820); here it gets the hook's budget.
 */
beforeAll(async () => {
    await Promise.all([import('./calendar-layer-section'), import('./calendar-hub-section'), import('./meter-histogram-section')]);
}, 30_000);

describe('DesignSystemPage', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('renders the page header when DEMO_MODE is on', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        expect(screen.getByRole('heading', { name: /Raid Ledger — Design System/i, level: 1 })).toBeInTheDocument();
    });

    it.each([
        'Tokens',
        'Primitives — badges, chips, buttons, inputs, states',
        'Overlays and containers',
        'Pattern — filtering',
        'Semantic colour tokens',
        'Pattern — journey hero',
        'Pattern — week strip',
        'Pattern — group marks and legend',
        'Pattern — own-calendar busy band and radio cards',
        'Pattern — server-schedule layer (plugin calendar layers)',
        'Pattern — hub suffix on event game lines',
        'Forms — the form primitives',
        'Pattern — Valheim trend chip',
        'Pattern — plugin hub widgets',
        'Pattern — hub hero banner',
        'Pattern — meter tones and CSS histogram',
        'Pattern — masonry-packed card grid',
        'Pattern — wizard sub-step rail',
        'Pattern — signed-out plugin public card',
    ])('renders the "%s" section heading', async (heading) => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        // findByRole: the calendar layer + hub samples are lazy (preloaded above); the
        // lazy wrapper still resolves a tick after the first render.
        expect(
            await screen.findByRole('heading', { name: heading, level: 2 }, { timeout: 5000 }),
        ).toBeInTheDocument();
    });

});

describe('DesignSystemPage — Forms section', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('the Forms section mounts the real primitives, wired through Field', async () => {
        demoMode(true);
        await renderWithFormsTail();
        const forms = screen.getByTestId('ds-forms');
        const invalid = within(forms).getByRole('textbox', { name: 'Event name' });
        expect(invalid).toHaveAttribute('aria-invalid', 'true');
        expect(invalid).toHaveAccessibleDescription('Give the event a name.');
        expect(within(forms).getByRole('button', { name: 'Save #lobby-a' })).toHaveAttribute('aria-busy', 'true');
    });

    it('the Forms section mounts the slice-B controls (select, counter, checkbox, radios, slider)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const forms = screen.getByTestId('ds-forms');
        expect(within(forms).getByRole('combobox', { name: 'Timezone' })).toHaveAccessibleDescription('Pick a timezone.');
        expect(within(forms).getByRole('textbox', { name: 'Reason' })).toHaveAccessibleDescription(/\/200/);
        expect(within(forms).getByRole('checkbox', { name: 'Select all' })).toBePartiallyChecked();
        expect(within(forms).getByRole('radiogroup', { name: 'Duration' })).toBeInTheDocument();
        expect(within(forms).getByRole('radio', { name: '2h' })).toBeChecked();
        expect(within(forms).getByRole('slider', { name: 'Min owners' })).toHaveValue('3');
    });

    it('the Forms section mounts SearchInput and a working Combobox (slice C)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const forms = screen.getByTestId('ds-forms');
        expect(within(forms).getByRole('searchbox', { name: 'Search players' })).toHaveValue('thrall');
        expect(within(forms).getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
        const game = within(forms).getByRole('combobox', { name: 'Game' });
        expect(game).toHaveAttribute('aria-expanded', 'false');
        fireEvent.keyDown(game, { key: 'ArrowDown' });
        expect(game).toHaveAttribute('aria-expanded', 'true');
        expect(within(screen.getByRole('listbox', { name: 'Game' })).getAllByRole('option').length).toBeGreaterThan(1);
    });

    it('the Forms section renders the segmented "All" filter and the row-menu recipes (ROK-1653)', async () => {
        demoMode(true);
        await renderWithFormsTail();
        const forms = screen.getByTestId('ds-forms');
        const themes = within(forms).getByRole('radiogroup', { name: 'Filter by theme' });
        expect(within(themes).getByRole('radio', { name: 'All (6)' })).toBeChecked();
        expect(within(forms).getByText('Showing all 6 jobs')).toBeInTheDocument();
        fireEvent.click(within(themes).getByRole('radio', { name: 'Discord (2)' }));
        expect(within(forms).getByText('Showing 2 Discord jobs')).toBeInTheDocument();
        fireEvent.click(within(themes).getByRole('radio', { name: 'All (6)' }));
        expect(within(forms).getByText('Showing all 6 jobs')).toBeInTheDocument();
        const menu = within(forms).getByRole('menu', { name: 'Row actions' });
        expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit role', 'Kick', 'Ban']);
        expect(within(menu).getByRole('menuitem', { name: 'Ban' })).toHaveClass('text-danger', '[&>[data-button-label]]:w-full');
        expect(within(menu).getByRole('menuitem', { name: 'Edit role' })).not.toHaveClass('text-danger');
    });

    it('renders token swatches for the surface roles', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        for (const token of ['--color-backdrop', '--color-surface', '--color-panel', '--color-foreground', '--color-edge']) {
            expect(screen.getByTestId(`swatch-live-${token}`)).toBeInTheDocument();
        }
    });
});

describe('DesignSystemPage — Forms section: cross-row save lock', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('the Forms section renders the one-save-at-a-time row lock: loading on the saving row, disabled on its sibling', async () => {
        demoMode(true);
        await renderWithFormsTail();
        const rowsGroup = within(screen.getByTestId('ds-forms')).getByRole('group', { name: 'Rows sharing one save' });
        const saving = within(rowsGroup).getByRole('button', { name: 'Save #lobby-a' });
        expect(saving).toHaveAttribute('aria-busy', 'true');
        expect(saving).toBeEnabled();
        const locked = within(rowsGroup).getByRole('button', { name: 'Save #lobby-b' });
        expect(locked).toBeDisabled();
        expect(locked).not.toHaveAttribute('aria-busy');
    });
});

describe('DesignSystemPage — Filtering section', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('shows the desktop and phone filtering demos side by side', () => {
        demoMode(true);
        const restore = withViewportWidth(1280);
        try {
            renderWithProviders(<DesignSystemPage />);
            expect(screen.getByTestId('ds-filter-do')).toBeInTheDocument();
            expect(screen.getByTestId('ds-filter-phone')).toBeInTheDocument();
            // The canonical panel owns "Clear all" — inline, in the desktop demo itself.
            expect(within(screen.getByTestId('ds-filter-do')).getByRole('button', { name: /clear all/i })).toBeInTheDocument();
        } finally {
            restore();
        }
    });

    it('mounts no real (fixed) Filters FAB below 1024px — the live desktop demo is gated to ≥1024px', () => {
        demoMode(true);
        const restore = withViewportWidth(800);
        try {
            renderWithProviders(<DesignSystemPage />);
            expect(screen.queryByTestId('filter-fab')).toBeNull();
            expect(screen.getByTestId('ds-filter-do')).toHaveTextContent(/renders at 1024px and up/);
        } finally {
            restore();
        }
    });
});

describe('DesignSystemPage — scheme switcher', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('offers every registered scheme and starts on the viewer’s current one', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const select = screen.getByRole('combobox', { name: /scheme/i }) as HTMLSelectElement;
        expect(select.options).toHaveLength(THEME_REGISTRY.length);
        expect(THEME_REGISTRY.map((t) => t.id)).toContain(select.value);
    });

    it('writes data-scheme (and data-variant for quest-log) onto <html>', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const select = screen.getByRole('combobox', { name: /scheme/i });

        fireEvent.change(select, { target: { value: 'sky' } });
        expect(document.documentElement.getAttribute('data-scheme')).toBe('sky');
        expect(document.documentElement.hasAttribute('data-variant')).toBe(false);

        // quest-log is the one scheme applied through data-variant, not data-scheme.
        fireEvent.change(select, { target: { value: 'quest-log' } });
        expect(document.documentElement.getAttribute('data-variant')).toBe('quest-log');

        fireEvent.change(select, { target: { value: 'ember' } });
        expect(document.documentElement.getAttribute('data-scheme')).toBe('ember');
        expect(document.documentElement.hasAttribute('data-variant')).toBe(false);
    });
});

describe('DesignSystemPage — side-by-side toggle', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('is off by default — one copy of each section, no family columns', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        expect(screen.queryByTestId('ds-family-dark')).not.toBeInTheDocument();
        expect(screen.getAllByRole('heading', { name: 'Tokens', level: 2 })).toHaveLength(1);
    });

    it('renders both families with the sections duplicated', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        fireEvent.click(screen.getByRole('button', { name: /side by side/i }));

        const dark = screen.getByTestId('ds-family-dark');
        const light = screen.getByTestId('ds-family-light');
        // Light is genuinely scoped; dark shows the root, which is pinned below.
        expect(light).toHaveAttribute('data-scheme', 'light');
        expect(dark).not.toHaveAttribute('data-scheme');
        expect(dark.contains(light)).toBe(false);

        for (const heading of ['Tokens', 'Accent hues', 'Pattern — filtering', 'Semantic colour tokens', 'Pattern — week strip']) {
            expect(within(dark).getByRole('heading', { name: heading, level: 2 })).toBeInTheDocument();
            expect(within(light).getByRole('heading', { name: heading, level: 2 })).toBeInTheDocument();
        }
        // The DO / DON'T pair is inside both columns, not only the dark one.
        expect(within(dark).getByTestId('ds-filter-phone')).toBeInTheDocument();
        expect(within(light).getByTestId('ds-filter-phone')).toBeInTheDocument();
    });

    it('pins the root to default-dark while on, and restores the scheme when off', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const select = screen.getByRole('combobox', { name: /scheme/i });
        fireEvent.change(select, { target: { value: 'sky' } });
        expect(document.documentElement.getAttribute('data-scheme')).toBe('sky');

        const toggle = screen.getByRole('button', { name: /side by side/i });
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');
        expect(screen.getByTestId('ds-side-by-side-note')).toBeInTheDocument();

        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-pressed', 'false');
        expect(document.documentElement.getAttribute('data-scheme')).toBe('sky');
        expect(screen.queryByTestId('ds-family-light')).not.toBeInTheDocument();
    });
});

describe('DesignSystemPage — side-by-side toggle: restore', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('keeps a scheme picked WHILE the comparison is up (no stale restore)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const select = screen.getByRole('combobox', { name: /scheme/i });
        fireEvent.change(select, { target: { value: 'sky' } });

        const toggle = screen.getByRole('button', { name: /side by side/i });
        fireEvent.click(toggle);
        expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');

        // The viewer changes their mind with the comparison still on.
        fireEvent.change(select, { target: { value: 'ember' } });
        fireEvent.click(toggle);
        // Their later choice wins — it is NOT reverted to the pre-toggle 'sky'.
        expect(document.documentElement.getAttribute('data-scheme')).toBe('ember');
    });

    it('leaves a light viewer’s hidden dark-theme preference untouched', () => {
        demoMode(true);
        // A viewer resolved to a LIGHT scheme who also holds a custom dark theme.
        useThemeStore.getState().setDarkTheme('ember');
        useThemeStore.getState().setLightTheme('sky');
        useThemeStore.getState().setMode('light');
        expect(useThemeStore.getState().darkTheme).toBe('ember');

        const { unmount } = renderWithProviders(<DesignSystemPage />);
        fireEvent.click(screen.getByRole('button', { name: /side by side/i }));
        expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');

        unmount();
        // Pinning writes setDarkTheme('default-dark'); the cleanup must put
        // the viewer's own dark theme back, not just the resolved light one.
        expect(useThemeStore.getState().darkTheme).toBe('ember');
        expect(useThemeStore.getState().lightTheme).toBe('sky');
        expect(useThemeStore.getState().themeMode).toBe('light');
    });

    it('restores the viewer’s scheme on unmount', () => {
        demoMode(true);
        const { unmount } = renderWithProviders(<DesignSystemPage />);
        fireEvent.change(screen.getByRole('combobox', { name: /scheme/i }), { target: { value: 'ember' } });
        fireEvent.click(screen.getByRole('button', { name: /side by side/i }));
        expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');

        unmount();
        expect(document.documentElement.getAttribute('data-scheme')).toBe('ember');
    });
});

describe('DesignSystemPage — accents and gating', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('documents each accent hue with its dark shade and its light shade', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const row = screen.getByTestId('ds-accent-text-emerald-400');
        expect(within(row).getByText('#34d399')).toBeInTheDocument();
        expect(within(row).getByText('#065f46')).toBeInTheDocument();
        const chipOn = screen.getByTestId('ds-accent-text-amber-300');
        expect(within(chipOn).getByText('#92400e')).toBeInTheDocument();
    });

    it('renders nothing while system status is still loading', () => {
        mockUseSystemStatus.mockReturnValue({ data: undefined, isLoading: true });
        const { container } = renderWithProviders(<DesignSystemPage />);
        expect(container).toBeEmptyDOMElement();
    });

    it('redirects away when DEMO_MODE is off', () => {
        demoMode(false);
        renderWithProviders(<DesignSystemPage />);
        expect(screen.queryByRole('heading', { name: /Raid Ledger — Design System/i })).not.toBeInTheDocument();
    });
});

describe('DesignSystemPage — ROK-1586 sections', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('paints item-level in its own token and shows busy at the lifted AA values (ROK-2165)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        // ROK-2165: item level has its own token, both hexes shown; busy carries the lifted AA values.
        const itemLevel = screen.getByTestId('ds-semantic-item-level');
        expect(within(itemLevel).getByTitle('text-item-level')).toHaveClass('text-item-level');
        expect(within(itemLevel).getByText('#c180f7')).toBeInTheDocument();
        expect(within(itemLevel).getByText('#7a1fb0')).toBeInTheDocument();
        expect(within(screen.getByTestId('ds-semantic-busy')).getByText('#a78bfa')).toBeInTheDocument();
    });

    it('paints each semantic token in the class it documents, with both hexes', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const success = screen.getByTestId('ds-semantic-success');
        expect(within(success).getByTitle('bg-success')).toHaveClass('bg-success');
        expect(within(success).getByTitle('border-success/30')).toHaveClass('border-success/30');
        expect(within(success).getByText('#10b981')).toBeInTheDocument();
        expect(within(success).getByText('#065f46')).toBeInTheDocument();
        for (const name of ['warning', 'danger', 'busy', 'slot']) {
            expect(screen.getByTestId(`ds-semantic-${name}`)).toBeInTheDocument();
        }
        // ROK-1815: the faction pair paints via its own token classes, both hexes shown.
        const horde = screen.getByTestId('ds-semantic-faction-horde');
        expect(within(horde).getByTitle('bg-faction-horde/10')).toHaveClass('bg-faction-horde/10');
        expect(within(horde).getByText('#991b1b')).toBeInTheDocument();
        const alliance = screen.getByTestId('ds-semantic-faction-alliance');
        expect(within(alliance).getByTitle('text-faction-alliance')).toHaveClass('text-faction-alliance');
        expect(within(alliance).getByText('#1e40af')).toBeInTheDocument();
        // D-6: the solid button fill stays raw, shown beside the token it must not become.
        expect(screen.getByTestId('ds-button-raw')).toHaveClass('bg-emerald-600');
        expect(screen.getByTestId('ds-button-token')).toHaveClass('bg-success', 'text-white');
        expect(screen.getByTestId('ds-button-token'), '#0f172a on light #065f46 is 2.32:1 — the success fill takes a white label')
            .not.toHaveClass('text-foreground');
    });

    it('mounts the real JourneyHero in all three tones at both widths', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        for (const width of ['phone', 'desktop']) {
            const frame = screen.getByTestId(`ds-hero-${width}`);
            expect(within(frame).getAllByRole('list', { name: 'Lineup progress' })).toHaveLength(3);
            expect(within(frame).getAllByTestId('journey-manage')).toHaveLength(3);
        }
    });

    it('paints the week-strip bars from the shipped fill maps', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        expect(screen.getByTestId('ds-strip-group-all')).toHaveClass(GROUP_FILL.all);
        expect(screen.getByTestId('ds-strip-group-few')).toHaveClass('bg-danger/50');
        const split = screen.getByTestId('ds-strip-split');
        expect(split).toHaveClass('strip-bar-split');
        expect(split.style.getPropertyValue('--bar-l')).toBe(GROUP_GRADIENT.most);
        const busy = screen.getByTestId('ds-strip-busy');
        expect(busy.querySelector('[data-busy="true"]')).toHaveClass('bg-busy', 'w-[30%]');
    });

    it('mounts the real legend and marks cells with the shipped constants', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        expect(screen.getAllByTestId('group-week-legend')).toHaveLength(2);
        expect(screen.getAllByText('Someone busy')).toHaveLength(2);
        expect(screen.getByTestId('group-week-members')).toHaveTextContent('6 members · 4 fresh');
        expect(screen.getByTestId('ds-cell-busy')).toHaveClass('before:bg-busy');
        expect(screen.getByTestId('ds-cell-slot')).toHaveClass('outline-slot');
        expect(screen.getByTestId('ds-cell-picked')).toHaveClass('ring-success');
    });
});

describe('DesignSystemPage — ROK-1655 form foundation (Forms)', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('mounts the real PasswordInput: "Show Password" reveals the value', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const forms = screen.getByTestId('ds-forms');
        const input = within(forms).getByLabelText('Password', { selector: 'input' });
        expect(input).toHaveAttribute('type', 'password');
        const toggle = within(forms).queryByRole('button', { name: 'Show Password' });
        expect(toggle, 'Forms must mount PasswordInput (a toggle named "Show Password")').not.toBeNull();
        fireEvent.click(toggle!);
        expect(input, 'the PasswordInput toggle must reveal the value').toHaveAttribute('type', 'text');
        expect(within(forms).getByRole('button', { name: 'Hide Password' })).toBeInTheDocument();
    });

    it('mounts FilePicker, ColorInput and a brandColor Button', async () => {
        demoMode(true);
        await renderWithFormsTail();
        const forms = screen.getByTestId('ds-forms');
        expect(within(forms).queryByRole('button', { name: 'Upload logo' }), 'a FilePicker trigger must be present').not.toBeNull();
        expect(forms.querySelector('input[type="file"]'), 'the FilePicker keeps its hidden native input').not.toBeNull();
        expect(within(forms).queryByRole('textbox', { name: 'Accent' }), 'the ColorInput hex textbox must be present').not.toBeNull();
        expect(within(forms).queryByLabelText('Accent colour picker'), 'the ColorInput well must be present').not.toBeNull();
        const brand = within(forms).queryByRole('button', { name: 'Continue with GitHub' });
        expect(brand, 'a brandColor Button demo must be present').not.toBeNull();
        expect(brand).toHaveAttribute('data-brand-fill');
        const discord = within(forms).queryByRole('button', { name: 'Link Discord' });
        expect(discord, 'the Discord brand variant demo must be present (ROK-2346)').toHaveClass('bg-brand-discord', 'text-white');
        expect(within(forms).queryByRole('button', { name: 'Link Steam' }), 'the Steam brand variant demo must be present (ROK-2346)')
            .toHaveClass('bg-brand-steam-dark', 'text-white');
        expect(brand, 'white label on the dark server-sent fill').toHaveAttribute('data-brand-label', 'light');
        const accent = within(forms).queryByRole('button', { name: 'Light accent' });
        expect(accent, 'a light-accent brandColor demo must show the dark label (ROK-1472)').toHaveAttribute('data-brand-label', 'dark');
    });
});

describe('DesignSystemPage — ROK-1655 form foundation (Overlays)', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    function openFormModal(): HTMLElement {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const overlays = screen.getByTestId('ds-overlays');
        fireEvent.click(within(overlays).getByRole('button', { name: 'Open form modal' }));
        return screen.getByRole('dialog', { name: 'Edit note' });
    }

    it('the form Modal pins its footer outside the scrolling body', () => {
        const dialog = openFormModal();
        const footer = within(dialog).queryByTestId('modal-footer');
        expect(footer, 'the form Modal demo must pass a footer').not.toBeNull();
        const body = within(dialog).getByRole('textbox', { name: 'Note' }).closest('.overflow-y-auto');
        expect(body, 'the field must sit in the scrolling body').not.toBeNull();
        expect(body!.contains(footer), 'the footer must sit outside the scroll body').toBe(false);
    });

    it('a dirty Escape asks "Discard your changes?"; Keep editing returns to the draft', () => {
        const dialog = openFormModal();
        const note = within(dialog).getByRole('textbox', { name: 'Note' });
        fireEvent.change(note, { target: { value: 'half-typed' } });
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Discard your changes?' }), 'a dirty Escape must ask first').not.toBeNull();
        expect(screen.getByRole('dialog', { name: 'Edit note' })).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('discard-changes-keep'));
        expect(screen.queryByRole('dialog', { name: 'Discard your changes?' })).toBeNull();
        expect(note).toHaveValue('half-typed');
    });

    it('a dirty Cancel asks too; Save closes without asking', () => {
        const dialog = openFormModal();
        fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'half-typed' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('dialog', { name: 'Discard your changes?' }), 'a dirty Cancel must ask first').not.toBeNull();
        fireEvent.click(screen.getByTestId('discard-changes-discard'));
        expect(screen.queryByRole('dialog', { name: 'Edit note' }), 'Discard must close the modal').toBeNull();
        fireEvent.click(within(screen.getByTestId('ds-overlays')).getByRole('button', { name: 'Open form modal' }));
        const again = screen.getByRole('dialog', { name: 'Edit note' });
        fireEvent.change(within(again).getByRole('textbox', { name: 'Note' }), { target: { value: 'kept' } });
        fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
        expect(screen.queryByRole('dialog', { name: 'Discard your changes?' }), 'Save is unguarded').toBeNull();
        expect(screen.queryByRole('dialog', { name: 'Edit note' })).toBeNull();
    });

    it('the form BottomSheet has a pinned footer and guards a dirty Escape', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        fireEvent.click(within(screen.getByTestId('ds-overlays')).getByRole('button', { name: 'Open form sheet' }));
        expect(screen.queryByTestId('bottom-sheet-footer'), 'the form sheet demo must pass a footer').not.toBeNull();
        fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'half-typed' } });
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Discard your changes?' }), 'a dirty sheet Escape must ask first').not.toBeNull();
    });
});

/**
 * ROK-1648 L13 — dev-gallery follow-ups flagged by the PR-1 plan writer: a
 * long-form variant of each form overlay, so the pinned footer can be checked
 * against a scrolling body without browser zoom, and a FilePicker pick counter
 * that makes re-picking the same file visible.
 */
describe('DesignSystemPage — ROK-1648 L13 dev-gallery demos', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    /** Opens the long variant by its trigger; the trigger must exist (asserted, not thrown). */
    function openLong(trigger: string): void {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const button = within(screen.getByTestId('ds-overlays')).queryByRole('button', { name: trigger });
        expect(button, `a "${trigger}" trigger must be present`).not.toBeNull();
        fireEvent.click(button!);
    }

    /** The filler overflows the scroll body, and the footer is a sibling outside it. */
    function expectScrollingBodyAndPinnedFooter(footerTestId: string): void {
        const filler = screen.queryByTestId('ds-long-filler');
        expect(filler, 'the long variant must render the filler rows').not.toBeNull();
        expect(within(filler!).getAllByRole('textbox').length, 'the filler must be ~25 Field + Input rows').toBeGreaterThanOrEqual(25);
        const body = filler!.closest('.overflow-y-auto');
        expect(body, 'the filler must sit in the scrolling body').not.toBeNull();
        const footer = screen.getByTestId(footerTestId);
        expect(body!.contains(footer), 'the footer must stay outside the scroll body').toBe(false);
        expect(within(footer).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    }

    it('the long form Modal scrolls its body under the pinned footer', () => {
        openLong('Open long form modal');
        expect(screen.queryByRole('dialog', { name: 'Edit long note' }), 'the long form modal must open').not.toBeNull();
        expectScrollingBodyAndPinnedFooter('modal-footer');
    });

    it('the long form BottomSheet scrolls its body under the pinned footer', () => {
        openLong('Open long form sheet');
        expect(screen.queryByRole('dialog', { name: 'Edit long note' }), 'the long form sheet must open').not.toBeNull();
        expectScrollingBodyAndPinnedFooter('bottom-sheet-footer');
    });

    it('the short form Modal stays short (no filler)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        fireEvent.click(within(screen.getByTestId('ds-overlays')).getByRole('button', { name: 'Open form modal' }));
        const dialog = screen.getByRole('dialog', { name: 'Edit note' });
        expect(within(dialog).queryByTestId('ds-long-filler'), 'the short variant must not render the filler').toBeNull();
    });

    it('the FilePicker demo counts every pick, so re-picking the same file is visible', async () => {
        demoMode(true);
        await renderWithFormsTail();
        const forms = screen.getByTestId('ds-forms');
        const input = forms.querySelector<HTMLInputElement>('input[type="file"]:not([disabled])')!;
        const logo = new File(['png'], 'logo.png', { type: 'image/png' });
        await userEvent.upload(input, logo);
        expect(within(forms).queryByText('Picked logo.png · 1 pick'), 'the first pick must read "· 1 pick"').not.toBeNull();
        await userEvent.upload(input, logo);
        expect(within(forms).queryByText('Picked logo.png · 2 picks'), 'the same file picked again must bump the counter').not.toBeNull();
    });
});

// §4.2 / TDB:1949 — the rendered stretched-button card: sibling controls, never nested.
describe('DesignSystemPage — stretched-button card', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('the card action, the name link and Remove are siblings, each firing only itself', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const card = screen.getByTestId('ds-stretched-card');
        const interactive = 'a[href], button, [role="button"], [tabindex]';
        const nested = [...card.querySelectorAll(interactive)].filter((el) => el.parentElement?.closest(interactive));
        expect(nested, 'controls nested inside another control').toEqual([]);
        const action = within(card).getByRole('button', { name: 'Manage tank slot 1 (Thrall)' });
        expect(action.className.split(' '), 'the gallery card renders the StretchedAction primitive').toContain('-inset-px');
        fireEvent.click(action);
        expect(card).toHaveTextContent('Last click: card action');
        fireEvent.click(within(card).getByRole('button', { name: 'Remove Thrall from slot' }));
        expect(card).toHaveTextContent('Last click: Remove');
        expect(within(card).getByTitle('Tentative — may not attend')).toHaveClass('relative');
    });
});

describe('DesignSystemPage — ROK-1738 stacked BottomSheet (Overlays)', () => {
    beforeEach(() => { mockUseSystemStatus.mockReset(); });

    it('opens a stacked sheet from inside a modal, painted above it (the sheet mounted first)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        fireEvent.click(within(screen.getByTestId('ds-overlays')).getByRole('button', { name: 'Open host modal' }));
        fireEvent.click(within(screen.getByRole('dialog', { name: 'Host modal' })).getByRole('button', { name: 'Open stacked sheet' }));
        const sheet = screen.getByRole('dialog', { name: 'Stacked sheet' });
        const host = screen.getByRole('dialog', { name: 'Host modal' });
        expect(paintsAbove(overlayLayer(sheet), overlayLayer(host)), 'the stacked sheet must paint above its host modal').toBe(true);
    });
});

describe('DesignSystemPage — NP-3 synced away row (ROK-1595)', () => {
    it('mounts the real away list with a manual row and the quiet synced row (NP-3)', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const frame = screen.getByTestId('ds-away-rows');
        const rows = within(frame).getAllByTestId('away-row');
        expect(rows.map((r) => r.dataset['source'])).toEqual(['manual', 'calendar']);
        expect(within(frame).getByTestId('away-calendar-divider')).toHaveTextContent('From your calendars');
        const synced = rows[1];
        if (!synced) throw new Error('the synced away row is missing');
        expect(within(synced).getByRole('button', { name: /ignore/i })).toBeInTheDocument();
    });
});

describe('DesignSystemPage — TabRow demo (ROK-1785)', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
        window.history.replaceState(null, '', '/');
    });

    it('mounts the real TabRow: hash links, hidden tab dropped, panel id prefixed', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const demo = screen.getByTestId('ds-tab-row');
        const nav = within(demo).getByRole('navigation', { name: 'Demo page sections' });
        expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
        expect(within(nav).queryByRole('link', { name: 'Loot' })).toBeNull();
        expect(within(demo).getByRole('region', { name: 'Overview' })).toHaveAttribute('id', 'ds-tab-overview');
    });

    it('shows the TabRow More menu demo (ROK-1876) with both phone rows', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const demo = screen.getByTestId('ds-tab-row-more');
        expect(within(demo).getByRole('navigation', { name: 'Demo page sections, phone' })).toBeInTheDocument();
        const pinned = within(demo).getByRole('navigation', { name: 'Demo page sections, Resources active' });
        expect(within(pinned).getAllByRole('link').length, 'jsdom has no layout, so every shown tab (Loot is hidden) stays in the row').toBe(5);
    });
});

describe('DesignSystemPage — ROK-1868 markdown (Forms, V13)', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('mounts the real MarkdownBlock sample (lazy demo chunk)', async () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const block = await within(screen.getByTestId('ds-forms')).findByTestId('ds-markdown-block');
        expect(block.querySelector('ul'), 'MarkdownBlock sample must render a bulleted list').not.toBeNull();
        expect(block.querySelector('ol'), 'MarkdownBlock sample must render a numbered list').not.toBeNull();
    });

    it('mounts the lazy MarkdownEditor demo: the real toolbar arrives once the chunk loads', async () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const forms = screen.getByTestId('ds-forms');
        const toolbar = await within(forms).findByRole('toolbar', { name: 'Formatting' }, { timeout: 5000 });
        expect(within(toolbar).getByRole('button', { name: 'Bold' })).toBeInTheDocument();
        expect(within(forms).getByTestId('ds-md-editor')).toHaveAttribute('data-md-editor');
    });
});

describe('DesignSystemPage — hub row bits demo (ROK-1883)', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('mounts the real HubViewerAction in View / Join / Joined / Leader / Banned, plus the Hidden chip', () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const demo = screen.getByTestId('ds-hub-row-bits');
        expect(within(demo).getByRole('link', { name: 'View Valheim Dedicated' })).toHaveAttribute('href', '/hubs/310');
        expect(within(demo).getByRole('link', { name: 'Claim your character to join: Iron Remnant' })).toHaveAttribute('href', '/hubs/320?claim=roster');
        expect(within(demo).getByRole('button', { name: 'Join Tavern Regulars' })).toBeEnabled();
        expect(within(demo).getByText('Joined')).toHaveAttribute('data-tone', 'success');
        expect(within(demo).getByText('Leader')).toHaveAttribute('data-tone', 'success');
        expect(within(demo).getByText('Banned')).toHaveAttribute('data-tone', 'danger');
        expect(within(demo).getByText('Hidden')).toHaveAttribute('data-tone', 'warning');
    });
});

describe('DesignSystemPage — plugin hub widgets (ROK-1909)', () => {
    beforeEach(() => {
        mockUseSystemStatus.mockReset();
    });

    it('renders a sample HubGameWidget through the real cell builder: ready, skeleton and contained error', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const demo = screen.getByTestId('ds-hub-widgets');
        expect(await within(demo).findByTestId('ds-hub-widget-body')).toBeInTheDocument();
        expect(within(demo).getByRole('heading', { name: 'Class breakdown' })).toBeInTheDocument();
        expect(within(demo).getByTestId('hub-widget-loading')).toHaveAttribute('aria-busy', 'true');
        expect(await within(demo).findByRole('alert')).toHaveTextContent("Couldn't load this widget.");
        expect(document.getElementById('hub-widget-ds-demo-classes')).not.toBeNull();
    });

    it('renders every GuildMeter tone and the CSS histogram (§3.2 / §4.30)', async () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const meters = await screen.findByTestId('ds-guild-meter', undefined, { timeout: 5000 });
        expect(within(meters).getAllByRole('meter').map((m) => m.getAttribute('aria-label')))
            .toEqual(['success meter 80%', 'warning meter 45%', 'neutral meter 62%']);
        const histogram = screen.getByTestId('ds-css-histogram');
        expect(within(histogram).getByRole('link', { name: 'Levels 50–60: 14 members' })).toBeInTheDocument();
        expect(within(histogram).getAllByRole('link')).toHaveLength(6);
    });

    it('renders the shared ranked row with a plain rank and with the medal badge slot (§3.2, ROK-2148)', async () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const plain = await screen.findByTestId('ds-ranked-plain', undefined, { timeout: 5000 });
        expect(within(plain).getAllByTestId('ranked-row-rank').map((r) => r.textContent)).toEqual(['1', '2', '3', '4']);
        expect(within(plain).queryByTestId('contributions-rank')).not.toBeInTheDocument();
        const medal = screen.getByTestId('ds-ranked-medal');
        expect(within(medal).getAllByTestId('contributions-rank').map((r) => r.getAttribute('data-rank'))).toEqual(['1', '2', '3', '4']);
        expect(within(medal).queryByTestId('ranked-row-rank')).not.toBeInTheDocument();
        expect(within(medal).getAllByRole('meter')).toHaveLength(4);
    });

    it('renders the arrange list (§4.28) through the real ArrangeRow: arrows reorder and announce', async () => {
        demoMode(true);
        renderWithProviders(<DesignSystemPage />);
        const demo = screen.getByTestId('ds-arrange-list');
        fireEvent.click(await within(demo).findByRole('button', { name: 'Move Latest post down' }));
        expect(within(demo).getAllByRole('listitem')[1]).toHaveAttribute('data-testid', 'arrange-row-gm-post');
        expect(within(demo).getByTestId('ds-arrange-live')).toHaveTextContent('Latest post moved to position 2 of 4.');
        expect(within(demo).getByTestId('arrange-row-discord')).toHaveAttribute('data-hidden', 'true');
    });
});
