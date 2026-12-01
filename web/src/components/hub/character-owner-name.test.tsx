/** ROK-2387 — `CharacterOwnerName`: name alone, name + Discord owner, truncation priority. */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CharacterOwnerName } from './character-owner-name';
import { characterOwnerText, ownerFor, ownerLabel } from './character-owner-name.helpers';

describe('CharacterOwnerName', () => {
    it('renders the name alone with no empty parentheses when the owner is absent', () => {
        const { container } = render(<CharacterOwnerName name="Thrall" />);
        expect(container.textContent).toBe('Thrall');
        expect(screen.queryByTestId('character-owner-discord')).toBeNull();
    });

    it('treats a blank owner label as absent', () => {
        const { container } = render(<CharacterOwnerName name="Thrall" ownerDiscordName="   " />);
        expect(container.textContent).toBe('Thrall');
    });

    it('renders the muted Discord parenthetical after the name', () => {
        render(<CharacterOwnerName name="Thrall" ownerDiscordName="roknua" />);
        const owner = screen.getByTestId('character-owner-discord');
        expect(owner).toHaveTextContent('(roknua)');
        expect(owner.className).toContain('text-muted');
    });

    it('gives screen readers "Discord <name>" and hides the visual parentheses', () => {
        render(<CharacterOwnerName name="Thrall" ownerDiscordName="roknua" />);
        const srOnly = screen.getByText(', Discord roknua');
        expect(srOnly.className).toContain('sr-only');
        expect(screen.getByText('(roknua)')).toHaveAttribute('aria-hidden', 'true');
        const spoken = Array.from(screen.getByTestId('character-owner-name').querySelectorAll('*'))
            .filter((el) => el.children.length === 0 && el.closest('[aria-hidden="true"]') === null)
            .map((el) => el.textContent ?? '')
            .join('');
        expect(spoken).toBe('Thrall, Discord roknua');
    });

    it('truncates the Discord part first and keeps the name from shrinking', () => {
        render(<CharacterOwnerName name="Thrall" ownerDiscordName="roknua" />);
        const owner = screen.getByTestId('character-owner-discord');
        expect(owner.className).toContain('truncate');
        expect(owner.className).toContain('min-w-0');
        const nameSpan = screen.getByText('Thrall');
        expect(nameSpan.className).toContain('shrink-0');
        expect(screen.getByTestId('character-owner-name').className).toContain('min-w-0');
    });
});

describe('characterOwnerText / ownerLabel', () => {
    it('formats the plain-text label and drops a missing owner', () => {
        expect(characterOwnerText('Thrall', 'roknua')).toBe('Thrall (roknua)');
        expect(characterOwnerText('Thrall', null)).toBe('Thrall');
        expect(characterOwnerText('Thrall', undefined)).toBe('Thrall');
        expect(ownerLabel(' roknua ')).toBe('roknua');
    });

    it('looks owners up by character id, stringifying numeric ids', () => {
        expect(ownerFor({ '7': 'roknua' }, 7)).toBe('roknua');
        expect(ownerFor({ abc: 'roknua' }, 'abc')).toBe('roknua');
        expect(ownerFor({ abc: 'roknua' }, null)).toBeUndefined();
        expect(ownerFor(undefined, 'abc')).toBeUndefined();
    });
});
