/**
 * ROK-1969 review MAJOR 3 — a built-in plugin (Core) cannot be deactivated or
 * uninstalled (the api answers 400), so the admin plugin card never offers it.
 * (ROK-2424: the legacy `components/admin/PluginCard` half was dead code and
 * was deleted with its specs.)
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { emptyPluginHubManifest, type PluginInfoDto } from '@raid-ledger/contract';
import { renderWithProviders } from '../../../test/render-helpers';
import { PluginCard } from './PluginCard';

const core: PluginInfoDto = {
    slug: 'core', name: 'Core', version: '1.0.0', description: 'Built in.', author: { name: 'Raid Ledger' },
    builtIn: true, hub: emptyPluginHubManifest(), gameSlugs: [], capabilities: [], integrations: [],
    status: 'active', installedAt: null,
};
const handlers = { onInstall: vi.fn(), onUninstall: vi.fn(), onActivate: vi.fn(), onDeactivate: vi.fn() };

describe('pages/admin/plugins PluginCard — built-in plugin', () => {
    it.each(['active', 'inactive', 'not_installed'] as const)('offers no lifecycle button when %s', (status) => {
        renderWithProviders(<PluginCard plugin={{ ...core, status }} {...handlers} isPending={false} />);
        for (const label of ['Install', 'Activate', 'Deactivate', 'Uninstall']) {
            expect(screen.queryByRole('button', { name: label })).toBeNull();
        }
    });

    it('still offers Deactivate on an active non-built-in plugin', () => {
        renderWithProviders(<PluginCard plugin={{ ...core, slug: 'valheim', builtIn: false }} {...handlers} isPending={false} />);
        expect(screen.getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
    });
});
