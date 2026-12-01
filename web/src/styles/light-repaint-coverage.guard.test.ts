import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { stripComments } from './wcag-contrast';
import { lightSchemes } from './light-scheme-css';
import { stripComments as stripCodeComments } from '../test/form-primitives-count';
import {
    darkFirstTextUses,
    lightRepaintedClasses,
    rawNeutralChromeUses,
    unrepainted,
    type ClassUse,
} from './light-repaint-coverage';

/**
 * Light-family repaint coverage guard (ROK-2338).
 *
 * `raw-hue-light.guard.test.ts` measures the repaints `index.css` HAS; this guard fails on a
 * class the app USES that has none. It scans shipped markup (`web/src` minus the DEMO_MODE-only
 * `dev/` tree and test files, comments stripped) for every dark-first raw text class —
 * `[variant:]text-{hue}-{50…600}[/alpha]`, accents and neutrals — and requires a light-scoped
 * `color:` repaint of that exact class (a `hover:` use needs a `hover:` repaint: the plain
 * repaint is unlayered and does not reach the hover state). It also fails on raw neutral
 * chrome (`bg-zinc-800`, `fill-slate-700` …) — those have tokens (`bg-panel`, `fill-overlay`).
 *
 * Fix a failure by switching to a token (`text-muted`, `text-success`, `bg-panel` …) or by
 * adding a repaint to the light block in `index.css` that clears AA (the raw-hue guard then
 * measures it — add the hue to its TINT_500 if it is new).
 */

const SRC = resolve(__dirname, '..');
const css = stripComments(readFileSync(join(SRC, 'index.css'), 'utf-8'));
const REPAINTED = lightRepaintedClasses(css, lightSchemes(css).map((s) => s.name));

function shippedSources(): { file: string; src: string }[] {
    return (readdirSync(SRC, { recursive: true }) as string[])
        .map((f) => f.split(sep).join('/'))
        .filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.startsWith('dev/') && !f.startsWith('test/'))
        .sort()
        .map((file) => ({ file, src: stripCodeComments(readFileSync(join(SRC, file), 'utf-8')) }));
}

const SOURCES = shippedSources();
const TEXT_USES = SOURCES.flatMap(({ file, src }) => darkFirstTextUses(file, src));
const CHROME_USES = SOURCES.flatMap(({ file, src }) => rawNeutralChromeUses(file, src));
const fmt = (uses: ClassUse[]) => uses.map((u) => `${u.file}:${u.line} ${u.cls}`);

describe('light repaint coverage: the scanners see real input', () => {
    it('parses light repaints out of index.css, variants included', () => {
        expect(REPAINTED.size, 'no light-scoped `color:` repaints were parsed out of index.css').toBeGreaterThan(40);
        expect([...REPAINTED]).toEqual(
            expect.arrayContaining(['text-red-400', 'text-red-400/60', 'hover:text-red-300', 'group-hover:text-emerald-400']),
        );
    });

    it('skips keep-dark rules (cover-art badges, the fixed-dark tooltip)', () => {
        expect(REPAINTED.has('badge-overlay')).toBe(false);
        expect(REPAINTED.has('bg-gray-900')).toBe(false);
    });

    it('finds dark-first raw text classes in shipped markup', () => {
        expect(TEXT_USES.length, 'the scanner found no raw text classes — it is not reading web/src').toBeGreaterThan(100);
    });
});

describe('light repaint coverage: shipped markup (ROK-2338)', () => {
    it('every dark-first text-{hue}-{shade} the app uses has a light repaint', () => {
        expect(
            fmt(unrepainted(TEXT_USES, REPAINTED)),
            'these raw text classes have NO light repaint in index.css — they paint a dark-first shade on a light surface. Use a token or add an AA repaint',
        ).toEqual([]);
    });

    it('no raw neutral chrome (bg-zinc-700/800, fill-/stroke-slate-*) — use the surface tokens', () => {
        expect(
            fmt(CHROME_USES),
            'raw neutral chrome stays dark on light. Use bg-panel / bg-overlay / fill-panel / fill-overlay / stroke-faint …',
        ).toEqual([]);
    });
});

describe('light repaint coverage: the check fails on a miss', () => {
    const LIGHT = ['light', 'sky'];
    const SCOPE = ':is([data-scheme="light"],[data-scheme="sky"])';
    const fixtureCss = [
        `${SCOPE} .text-red-400 { color: #991b1b; }`,
        `@media (hover: hover) { ${SCOPE} .hover\\:text-red-300:hover { color: #7f1d1d; } }`,
        `${SCOPE} .bg-gray-900 .text-blue-400 { color: #60a5fa; }`,
        `[data-scheme="light"] .text-cyan-400 { color: #155e75; }`,
        `${SCOPE} .bg-red-500\\/10 { background-color: rgba(254, 226, 226, 0.6); }`,
        `${SCOPE} .bg-panel .text-amber-300 { color: #92400e; }`,
        `${SCOPE} .group:hover .group-hover\\:text-red-400 { color: #7f1d1d; }`,
    ].join('\n');
    const repainted = lightRepaintedClasses(fixtureCss, LIGHT);
    const uses = darkFirstTextUses(
        'x.tsx',
        '<p className="text-red-400 hover:text-red-300 text-blue-400 text-cyan-400 text-violet-300 hover:text-red-400 text-red-800 ' +
            'text-amber-300 group-hover:text-red-400 data-[state=open]:text-red-400 group-hover/card:text-red-400 text-red-400!" />',
    );

    it('reports exactly the uses without a light repaint of that exact class', () => {
        expect(unrepainted(uses, repainted).map((u) => u.cls)).toEqual([
            'text-blue-400', 'text-cyan-400', 'text-violet-300', 'hover:text-red-400', 'text-amber-300',
            'data-[state=open]:text-red-400', 'group-hover/card:text-red-400', 'text-red-400!',
        ]);
    });

    it('credits only the subject class: a context rule covers nothing outside its context', () => {
        expect(repainted.has('group-hover:text-red-400')).toBe(true);
        expect(['group', 'bg-panel', 'text-amber-300'].filter((c) => repainted.has(c))).toEqual([]);
    });

    it('ignores background repaints and shades that already read on light', () => {
        expect(repainted.has('bg-red-500/10')).toBe(false);
        expect(uses.map((u) => u.cls)).not.toContain('text-red-800');
    });

    it('flags raw neutral chrome but not tokens or cover-art zinc-600', () => {
        const found = rawNeutralChromeUses('y.tsx', 'bg-zinc-800 bg-zinc-700/50 fill-slate-700 stroke-gray-600 bg-panel fill-overlay bg-zinc-600/90');
        expect(found.map((u) => u.cls)).toEqual(['bg-zinc-800', 'bg-zinc-700/50', 'fill-slate-700', 'stroke-gray-600']);
    });
});
