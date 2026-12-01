import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './wcag-contrast';

/**
 * ROK-2346 (UX audit C8 + C9).
 *
 * C9 — Discord / Steam brand colours are FIXED tokens: declared once in `@theme`
 * and never remapped by a scheme block (a brand is the same in every theme). No
 * shipped source repeats the raw brand hex; callers use `bg-brand-*` or the
 * `Button` `discord` / `steam` variants.
 *
 * C8 — chart chrome and muted copy follow the theme: no shipped file carries the
 * zinc-400 `#a1a1aa` muted grey, and the attendance outcome series use tokens.
 */
const SRC = resolve(__dirname, '..');
const css = stripComments(readFileSync(join(SRC, 'index.css'), 'utf-8'));

const BRAND_TOKENS: Record<string, string> = {
    '--color-brand-discord': '#5865f2',
    '--color-brand-discord-hover': '#4752c4',
    '--color-brand-steam': '#1b2838',
    '--color-brand-steam-dark': '#171a21',
    '--color-brand-steam-hover': '#2a475e',
};
const BRAND_HEX = /#(?:5865f2|4752c4|1b2838|171a21|2a475e)\b/i;
/** The same five brand colours spelled as `rgb()` / `rgba()` channels. */
const BRAND_RGB = /rgba?\(\s*(?:88\s*,\s*101\s*,\s*242|71\s*,\s*82\s*,\s*196|27\s*,\s*40\s*,\s*56|23\s*,\s*26\s*,\s*33|42\s*,\s*71\s*,\s*94)\b/;
/** A `bg-brand-*` fill whose own classes or next line (its child icon) carry `text-foreground`. */
function darkOnBrandHits(): string[] {
    return shippedFiles().flatMap((file) => {
        const lines = stripComments(readFileSync(file, 'utf-8')).split('\n');
        return lines.flatMap((line, i) => {
            if (!/\bbg-brand-[\w-]+\b(?!\/)/.test(line)) return [];
            const own = /text-foreground/.test(line);
            const child = /text-foreground/.test(lines[i + 1] ?? '');
            return own || child ? [`${relative(SRC, file)}:${i + 1}`] : [];
        });
    });
}

/** Shipped `.ts` / `.tsx` / `.css` under web/src (no tests, no DEMO-only `dev/`, no `test/`). */
function shippedFiles(dir: string = SRC): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = join(dir, e.name);
        const rel = relative(SRC, full).split('\\').join('/');
        if (e.isDirectory()) return rel === 'dev' || rel === 'test' ? [] : shippedFiles(full);
        if (!/\.(tsx?|css)$/.test(e.name) || /\.(test|spec)\./.test(e.name)) return [];
        return [full];
    });
}

/** `file:line` of every line in shipped code (comments stripped) matching `re`. */
function hits(re: RegExp, skip: (line: string) => boolean = () => false): string[] {
    return shippedFiles().flatMap((file) => stripComments(readFileSync(file, 'utf-8')).split('\n')
        .flatMap((line, i) => (re.test(line) && !skip(line) ? [`${relative(SRC, file)}:${i + 1}`] : [])));
}

describe('brand tokens (ROK-2346 C9)', () => {
    it.each(Object.entries(BRAND_TOKENS))('%s is declared exactly once, as %s', (token, hex) => {
        const decls = [...css.matchAll(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`, 'g'))].map((m) => m[1]?.toLowerCase());
        expect(decls, `${token} must be declared once in @theme and never remapped by a scheme`).toEqual([hex]);
    });

    it('no shipped source repeats a raw Discord / Steam brand hex', () => {
        const isTokenDecl = (line: string): boolean => /--color-brand-[\w-]+:/.test(line);
        expect(hits(BRAND_HEX, isTokenDecl), 'use bg-brand-* / Button variant="discord|steam" instead').toEqual([]);
    });

    it('no shipped source repeats a brand colour as rgb() / rgba() channels', () => {
        expect(hits(BRAND_RGB), 'use bg-brand-* (with a /N tint) instead').toEqual([]);
    });

    it('a solid bg-brand-* fill never carries dark text-foreground on itself or its child icon', () => {
        expect(darkOnBrandHits(), 'brand fills are fixed dark/saturated in every scheme: use text-white').toEqual([]);
    });
});

describe('chart chrome and muted copy follow the theme (ROK-2346 C8)', () => {
    it('no shipped file hardcodes the #a1a1aa muted grey', () => {
        expect(hits(/#a1a1aa\b/i), 'use var(--color-muted) / chartPolarTick').toEqual([]);
    });

    it('the attendance donut paints its outcome series from tokens, not hex', () => {
        const src = stripComments(readFileSync(join(SRC, 'components/analytics/event-attendance-donut.tsx'), 'utf-8'));
        expect(src.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], 'attended / no-show / excused / unmarked must be tokens').toEqual([]);
    });

    it('no chart grid hardcodes a white rgba stroke', () => {
        expect(hits(/<(?:Polar|Cartesian)Grid\b[^>]*rgba\(\s*255\s*,\s*255\s*,\s*255/),
            'spread chartPolarGridProps / chartGridProps instead').toEqual([]);
    });
});
