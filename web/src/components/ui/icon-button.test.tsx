/**
 * ROK-2344 — IconButton: the accessible name, the 44px hit area that holds at
 * every visual size, the button contract (type, disabled, ref) and the paint.
 *
 * The REQUIRED `aria-label` is a compile-time contract, asserted with
 * `expectTypeOf` (checked by the web spec typecheck, tsconfig.test.json); the
 * runtime test proves the label reaches the accessibility tree.
 */
import { createRef } from 'react';
import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { IconButton } from './icon-button';
import type { IconButtonProps } from './icon-button';

function Glyph(): React.ReactNode {
    return <svg data-testid="glyph" />;
}

describe('IconButton — accessible name', () => {
    it('is named by its aria-label, and the icon is hidden from the a11y tree', () => {
        render(<IconButton aria-label="Close menu" onClick={() => {}}><Glyph /></IconButton>);
        const btn = screen.getByRole('button', { name: 'Close menu' });
        const visual = btn.querySelector('[data-icon-button-visual]');
        expect(visual).toHaveAttribute('aria-hidden', 'true');
        expect(visual).toContainElement(screen.getByTestId('glyph'));
    });

    it('declares aria-label as a REQUIRED string prop (type-level)', () => {
        type RequiredKeys<T> = { [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K }[keyof T];
        expectTypeOf<'aria-label'>().toExtend<RequiredKeys<IconButtonProps>>();
        expectTypeOf<IconButtonProps['aria-label']>().toEqualTypeOf<string>();
        expectTypeOf<Omit<IconButtonProps, 'aria-label'>>().not.toExtend<IconButtonProps>();
    });
});

describe('IconButton — hit area', () => {
    it.each(['xs', 'sm', 'md'] as const)('size %s keeps a 44px minimum hit area', (size) => {
        render(<IconButton aria-label="Step" size={size}><Glyph /></IconButton>);
        const btn = screen.getByRole('button', { name: 'Step' });
        expect(btn).toHaveClass('min-h-[44px]', 'min-w-[44px]');
    });

    it('draws the 24px visual inside the pad for size xs', () => {
        render(<IconButton aria-label="Step" size="xs"><Glyph /></IconButton>);
        const visual = screen.getByRole('button', { name: 'Step' }).querySelector('[data-icon-button-visual]');
        expect(visual).toHaveClass('h-6', 'w-6');
    });

    it('hitArea="overlay" keeps the box at the visual size and puts the 44px target on ::before', () => {
        render(<IconButton aria-label="Dismiss" size="xs" hitArea="overlay"><Glyph /></IconButton>);
        const btn = screen.getByRole('button', { name: 'Dismiss' });
        expect(btn).not.toHaveClass('min-h-[44px]');
        expect(btn).toHaveClass('relative', 'before:h-[max(100%,44px)]', 'before:w-[max(100%,44px)]');
    });

    it('keeps the focus ring off the box on a transparent offset', () => {
        render(<IconButton aria-label="Ring"><Glyph /></IconButton>);
        expect(screen.getByRole('button', { name: 'Ring' }))
            .toHaveClass('focus-visible:ring-2', 'focus-visible:ring-offset-2', 'focus-visible:ring-offset-transparent');
    });

    it('appends the caller className to the hit area (negative gutter margins)', () => {
        render(<IconButton aria-label="Close" className="-mr-2"><Glyph /></IconButton>);
        expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('-mr-2', 'min-w-[44px]');
    });
});

describe('IconButton — button contract', () => {
    it('defaults to type="button" so it never submits an enclosing form', () => {
        const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
        render(<form onSubmit={onSubmit}><IconButton aria-label="Go"><Glyph /></IconButton></form>);
        fireEvent.click(screen.getByRole('button', { name: 'Go' }));
        expect(screen.getByRole('button', { name: 'Go' })).toHaveAttribute('type', 'button');
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('a disabled IconButton is natively disabled and does not fire onClick', () => {
        const onClick = vi.fn();
        render(<IconButton aria-label="Up" disabled onClick={onClick}><Glyph /></IconButton>);
        const btn = screen.getByRole('button', { name: 'Up' });
        fireEvent.click(btn);
        expect(btn).toBeDisabled();
        expect(onClick).not.toHaveBeenCalled();
    });

    it('forwards its ref to the <button>', () => {
        const ref = createRef<HTMLButtonElement>();
        render(<IconButton ref={ref} aria-label="Ref"><Glyph /></IconButton>);
        expect(ref.current?.tagName).toBe('BUTTON');
    });
});

describe('IconButton — paint', () => {
    it('defaults to the ghost paint on token classes', () => {
        render(<IconButton aria-label="Ghost"><Glyph /></IconButton>);
        const visual = screen.getByRole('button', { name: 'Ghost' }).querySelector('[data-icon-button-visual]');
        expect(visual).toHaveClass('text-muted', 'group-hover:bg-overlay');
    });

    it('ghost-danger hovers to the danger tone', () => {
        render(<IconButton aria-label="Remove" variant="ghost-danger"><Glyph /></IconButton>);
        const visual = screen.getByRole('button', { name: 'Remove' }).querySelector('[data-icon-button-visual]');
        expect(visual).toHaveClass('text-muted', 'group-hover:text-danger');
    });

    it('on-fill inherits the banner label colour', () => {
        render(<IconButton aria-label="Fill" variant="on-fill"><Glyph /></IconButton>);
        const visual = screen.getByRole('button', { name: 'Fill' }).querySelector('[data-icon-button-visual]');
        expect(visual).toHaveClass('text-current', 'group-hover:bg-current/20');
    });
});
