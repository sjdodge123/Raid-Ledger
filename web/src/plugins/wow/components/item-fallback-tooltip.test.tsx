/**
 * ROK-2430 (L4815) — the fallback tooltip sits on a fixed-dark bg-gray-900
 * panel in every scheme, so each quality line must stay legible on #111827.
 * "Poor" used text-gray-500 (#6b7280, ~3.6:1, under AA); it now uses
 * text-gray-400 (#9ca3af, ~6.99:1), which the keep-dark rule in index.css
 * preserves in the light schemes.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { EquipmentItemDto } from '@raid-ledger/contract';
import { ItemFallbackTooltip } from './item-fallback-tooltip';

function createItem(overrides: Partial<EquipmentItemDto> = {}): EquipmentItemDto {
    return {
        slot: 'HEAD',
        name: 'Test Helm',
        itemId: 12345,
        quality: 'EPIC',
        itemLevel: 200,
        itemSubclass: 'Plate',
        enchantments: [],
        sockets: [],
        ...overrides,
    };
}

describe('ItemFallbackTooltip quality colour', () => {
    it('paints a Poor item name in text-gray-400, not the sub-AA text-gray-500', () => {
        render(<ItemFallbackTooltip item={createItem({ name: 'Broken Fang', quality: 'POOR' })} />);
        const name = screen.getByText('Broken Fang');
        expect(name.className).toMatch(/\btext-gray-400\b/);
        expect(name.className).not.toMatch(/\btext-gray-500\b/);
    });

    it('accepts a lower-case quality', () => {
        render(<ItemFallbackTooltip item={createItem({ name: 'Cracked Pot', quality: 'poor' })} />);
        expect(screen.getByText('Cracked Pot').className).toMatch(/\btext-gray-400\b/);
    });

    it('keeps the other qualities on their own hues', () => {
        render(<ItemFallbackTooltip item={createItem({ name: 'Doomblade', quality: 'EPIC' })} />);
        expect(screen.getByText('Doomblade').className).toMatch(/\btext-purple-400\b/);
    });
});
