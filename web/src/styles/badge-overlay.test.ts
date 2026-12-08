import { describe, it, expect } from 'vitest';
import { at } from '../test/defined';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { lightSchemes, parseSchemeGroup } from './light-scheme-css';

/**
 * Static analysis of the badge-overlay CSS rules (ROK-493).
 *
 * TD-1 required removing all !important declarations from badge-overlay rules
 * and replacing them with higher-specificity selectors. These tests validate
 * the CSS source to guard against regression.
 */

const cssPath = resolve(__dirname, '../index.css');
const css = readFileSync(cssPath, 'utf-8');

/**
 * Extract the badge-overlay rule block from the CSS source.
 * Captures from the badge-overlay comment header through the last
 * badge-overlay selector rule (before the next comment block or section).
 */
function extractBadgeOverlayBlock(): string {
    const lines = css.split('\n');
    const startIdx = lines.findIndex((l) => l.includes('Badge overlay:') || l.includes('badge-overlay'));
    if (startIdx === -1) return '';

    // Gather all consecutive lines that are part of the badge-overlay block
    const blockLines: string[] = [];
    for (let i = startIdx; i < lines.length; i++) {
        const line = at(lines, i);
        // Stop when we hit the next CSS section comment
        if (i > startIdx && line.startsWith('/*') && !line.includes('badge-overlay') && !line.includes('Badge overlay')) {
            break;
        }
        // Stop when we hit the next section (non-badge-overlay selector without badge-overlay)
        if (i > startIdx && line.match(/^\[data-scheme/) && !line.includes('badge-overlay')) {
            break;
        }
        blockLines.push(line);
    }
    return blockLines.join('\n');
}

const block = extractBadgeOverlayBlock();

function getDeclarations(prop: string) {
    return block.split('\n').filter((line) => line.includes(prop) && line.includes('.badge-overlay'));
}

describe('badge-overlay CSS — no !important (ROK-493)', () => {
    it('badge-overlay rules exist in index.css', () => {
        expect(block.length).toBeGreaterThan(0);
        expect(block).toContain('.badge-overlay');
    });

    it('badge-overlay rules do NOT use !important on color property', () => {
        const declarations = getDeclarations('color:');
        expect(declarations.length).toBeGreaterThan(0);
        for (const decl of declarations) {
            expect(decl).not.toContain('!important');
        }
    });

    it('badge-overlay rules do NOT use !important on background-color property', () => {
        const declarations = getDeclarations('background-color:');
        expect(declarations.length).toBeGreaterThan(0);
        for (const decl of declarations) {
            expect(decl).not.toContain('!important');
        }
    });

    it('badge-overlay rules do NOT use !important on border-color property', () => {
        const declarations = getDeclarations('border-color:');
        expect(declarations.length).toBeGreaterThan(0);
        for (const decl of declarations) {
            expect(decl).not.toContain('!important');
        }
    });

    it('badge-overlay rules contain zero !important declarations overall', () => {
        const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
        const ruleLines = withoutComments.split('\n').filter((line) => line.trim().length > 0);
        expect(ruleLines.length).toBeGreaterThan(0);
        for (const line of ruleLines) {
            expect(line).not.toContain('!important');
        }
    });
});

describe('badge-overlay CSS — selectors & coverage (ROK-493)', () => {
    it('uses :is(.badge-overlay, .badge-overlay *) selector pattern for specificity', () => {
        expect(block).toContain(':is(.badge-overlay, .badge-overlay *)');
    });

    it('rules are scoped under [data-scheme="light"]', () => {
        const selectorLines = block.split('\n')
            .filter((line) => line.includes('.badge-overlay') && line.includes('{'));
        expect(selectorLines.length).toBeGreaterThan(0);
        for (const line of selectorLines) {
            expect(line).toContain('[data-scheme="light"]');
        }
    });
});

/**
 * Every class a cover-art badge paints that index.css repaints for the light schemes needs a
 * `.badge-overlay` restore, or the badge shows the light-family shade on the dark art. The
 * desktop event card's cover carries the SeriesBadge, the LiveBadge, the Game Time badge and
 * the status badge (STATUS_STYLES).
 */
const SRC = resolve(__dirname, '..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf-8');
const COLOR_CLASS = /(?<![\w:-])(?:text|bg|border)-[a-z]+-\d{2,3}(?:\/\d{1,3})?(?![\w-])/g;

function coverBadgeClasses(): string[] {
    const sources = [
        read('components/events/SeriesBadge.tsx'),
        read('components/events/LiveBadge.tsx'),
        /function GameTimeBadge\(\)[\s\S]*?\n}/.exec(read('components/events/event-card.tsx'))?.[0] ?? '',
        /STATUS_STYLES[^{]*\{[^}]*\}/.exec(read('lib/event-utils.ts'))?.[0] ?? '',
    ];
    return [...new Set(sources.flatMap((src) => src.match(COLOR_CLASS) ?? []))].sort();
}

const COVER_CLASSES = coverBadgeClasses();
const esc = (cls: string) => cls.replace('/', '\\/');
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isLightRepainted = (cls: string) =>
    new RegExp(`:is\\(\\[data-scheme="light"\\][^()]*\\)\\s+\\.${reEsc(esc(cls))}\\s*\\{`).test(css);

describe('badge-overlay CSS — every repainted cover-badge class is restored', () => {
    it('the scan reads the cover badges: it finds the SeriesBadge and status classes', () => {
        expect(COVER_CLASSES).toEqual(expect.arrayContaining(['text-indigo-300', 'border-indigo-500/30', 'text-cyan-300']));
    });

    it.each(COVER_CLASSES)('cover-art badge class %s keeps its dark-theme colour on light', (cls) => {
        if (!isLightRepainted(cls)) return;
        expect(
            css.includes(`:is(.badge-overlay, .badge-overlay *).${esc(cls)} {`),
            `${cls} is repainted for the light schemes but has no .badge-overlay restore — the cover-art badge paints the light shade on dark art`,
        ).toBe(true);
    });
});

/**
 * A cover badge spelled with an accent token (STATUS_STYLES: `bg-success/10`, `text-warning` …)
 * flips with the family through `--color-<token>`, not a class rule, so the restore is a variable
 * pin on `.badge-overlay` under the light schemes — and its value must be the DARK `@theme` value
 * (TDB:2480).
 */
const TOKEN_CLASS = /(?<![\w:-])(?:text|bg|border)-(success|warning|danger)(?:\/\d{1,3})?(?![\w-])/g;
const STATUS_SRC = /STATUS_STYLES[^{]*\{[^}]*\}/.exec(read('lib/event-utils.ts'))?.[0] ?? '';
const COVER_TOKENS = [...new Set([...STATUS_SRC.matchAll(TOKEN_CLASS)].map((m) => m[1] ?? ''))].sort();
const themeValue = (token: string) =>
    new RegExp(`@theme\\s*\\{[\\s\\S]*?--color-${token}:\\s*(#[0-9a-fA-F]{3,8})`).exec(css)?.[1];
const PIN_MATCH = /:is\(([^()]*)\)\s+\.badge-overlay\s*\{([^}]*)\}/.exec(css);
const PIN_RULE = PIN_MATCH?.[2] ?? '';
const PIN_SCHEMES = parseSchemeGroup(PIN_MATCH?.[1] ?? '') ?? [];
const pinnedValue = (token: string) => new RegExp(`--color-${token}:\\s*(#[0-9a-fA-F]{3,8})`).exec(PIN_RULE)?.[1];

/**
 * The reverse direction (ROK-2430): a restore no cover-art badge paints is dead CSS that reads
 * like a live contract (twelve were left behind when STATUS_STYLES moved to the success /
 * warning / danger tokens). `badge-overlay-art-only.guard.test.ts` keeps the class on the
 * event card's cover, so COVER_CLASSES is every hue a badge-overlay site can paint.
 */
const RESTORED = [...css.matchAll(/:is\(\.badge-overlay, \.badge-overlay \*\)\.((?:[\w-]|\\\/)+)\s*\{/g)]
    .map((m) => (m[1] ?? '').replace('\\/', '/'));

describe('badge-overlay CSS — every restore is painted by a cover-art badge (ROK-2430)', () => {
    it('the scan reads the restores: it finds the Game Time badge restore', () => {
        expect(RESTORED).toEqual(expect.arrayContaining(['text-cyan-300', 'bg-cyan-500/20']));
    });

    it.each(RESTORED)('restored class %s is used by a badge-overlay site', (cls) => {
        expect(
            COVER_CLASSES,
            `.badge-overlay restores ${cls} but no cover-art badge paints it — delete the orphaned rule`,
        ).toContain(cls);
    });
});

describe('badge-overlay CSS — accent tokens on cover badges keep their dark value (TDB:2480)', () => {
    it('the status badge is spelled with the success / warning / danger tokens', () => {
        expect(COVER_TOKENS).toEqual(['danger', 'success', 'warning']);
        expect(STATUS_SRC).toContain('bg-success/10');
    });

    it('STATUS_STYLES carries no raw Tailwind hue', () => {
        expect(STATUS_SRC.match(COLOR_CLASS) ?? []).toEqual([]);
    });

    it.each(COVER_TOKENS)('--color-%s is pinned to its dark @theme value on .badge-overlay', (token) => {
        const dark = themeValue(token);
        expect(dark, `@theme declares no --color-${token}`).toBeDefined();
        expect(
            pinnedValue(token)?.toLowerCase(),
            `.badge-overlay under the light schemes must re-declare --color-${token}: ${dark} — the cover badge paints the light shade on dark art`,
        ).toBe(dark?.toLowerCase());
    });

    it('the token pin covers exactly the light schemes of the shared light token block', () => {
        const light = lightSchemes(css).map((s) => s.name).sort();
        expect(light.length, 'no light scheme parsed from index.css').toBeGreaterThan(0);
        expect(
            [...PIN_SCHEMES].sort(),
            'the .badge-overlay token pin must list every light scheme — a dropped one paints the light shade on dark art',
        ).toEqual(light);
    });

    it('the token pin sits inside the badge-overlay block (no !important)', () => {
        expect(block).toContain('--color-success: ');
        expect(PIN_RULE).not.toContain('!important');
    });
});
