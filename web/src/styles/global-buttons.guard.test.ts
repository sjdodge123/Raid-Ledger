import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { stripComments } from './wcag-contrast';
import { stripComments as stripTsComments } from '../test/form-primitives-count';

/**
 * ROK-2340: the legacy global `.btn` classes are RETIRED.
 *
 * `.btn-primary` was a hardcoded violet gradient, so the event page showed a
 * violet "Invite" beside the themed emerald "Join Event" (UX audit C7/D3). Every
 * caller now uses the `components/ui` `Button` primitive (or `buttonClass(...)`
 * on a router `<Link>` / real `<a>`). This guard keeps them gone: no stylesheet
 * may define the classes again, and no source string may use them.
 * (History: ROK-1901 had moved them into the eager `index.css`.)
 */
const SRC = resolve(__dirname, '..');
const RETIRED = ['btn', 'btn-sm', 'btn-primary', 'btn-secondary', 'btn-danger', 'btn-warning'];

/**
 * Any selector prelude that mentions `.cls` — bare, scoped (`[data-scheme] .cls`),
 * compound (`button.cls`, `.cls.btn-sm`) or with a pseudo (`.cls::before`).
 * Lookalikes (`.btn-slot`, `.today-btn`, `.de-btn-slot`) do not count.
 */
function mentionsClass(css: string, cls: string): boolean {
    const token = new RegExp(`\\.${cls}(?![\\w-])`);
    return [...css.matchAll(/([^{}]+)\{/g)].some((m) => token.test(m[1] ?? ''));
}

/** Retired class tokens used inside any string / template literal of a TS(X) source. */
function retiredTokensIn(src: string): string[] {
    const hits: string[] = [];
    // A backtick literal may span lines; a quoted one may not (JSX-text apostrophes).
    const LITERAL = /`((?:\\.|[^\\`])*)`|(["'])((?:\\.|(?!\2)[^\\\n])*)\2/g;
    for (const m of stripTsComments(src).matchAll(LITERAL)) {
        const tokens = (m[1] ?? m[3] ?? '').split(/[\s{}$]+/);
        hits.push(...tokens.filter((t) => RETIRED.includes(t)));
    }
    return hits;
}

const FILES = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.split(sep).join('/')).sort();
const read = (f: string): string => readFileSync(join(SRC, f), 'utf-8');
const STYLESHEETS = FILES.filter((f) => f.endsWith('.css')).map((f) => [f, stripComments(read(f))] as const);
const SOURCES = FILES.filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.endsWith('.d.ts'));

describe('legacy .btn classes are retired (ROK-2340)', () => {
    const indexCss = STYLESHEETS.find(([f]) => f === 'index.css')?.[1] ?? '';

    it('no stylesheet defines a retired .btn class', () => {
        const offenders = STYLESHEETS.flatMap(([f, css]) =>
            RETIRED.filter((cls) => mentionsClass(css, cls)).map((cls) => `${f}: .${cls}`),
        );
        expect(offenders, 'a stylesheet re-defines a retired .btn class — use the ui Button primitive').toEqual([]);
    });

    it('no source file uses a retired .btn class name', () => {
        const offenders = SOURCES.flatMap((f) => retiredTokensIn(read(f)).map((t) => `${f}: ${t}`));
        expect(offenders, 'use <Button variant=…> or buttonClass({ variant }) instead of the retired .btn classes').toEqual([]);
    });

    // fbce1b497 overwrote index.css with only one block, dropping `@import "tailwindcss"`
    // and every token — no utility class applied (19 fleet e2e failures).
    it('index.css still carries Tailwind and the theme tokens', () => {
        expect(indexCss, 'index.css lost `@import "tailwindcss"`').toMatch(/@import\s+["']tailwindcss["']/);
        expect(indexCss, 'index.css lost its `@theme` token block').toMatch(/@theme\s*\{/);
    });

    it('the scanners catch a re-introduction (self-check)', () => {
        expect(STYLESHEETS.map(([f]) => f)).toContain('pages/event-detail-page.css');
        expect(SOURCES).toContain('pages/event-detail/EventDetailSubComponents.tsx');
        expect(mentionsClass('.foo{}\n.btn-primary:hover {', 'btn-primary')).toBe(true);
        expect(mentionsClass(':is([data-scheme="light"],.x) .btn-secondary {', 'btn-secondary')).toBe(true);
        expect(mentionsClass('.foo .btn-primary:hover,\n.bar {', 'btn-primary')).toBe(true);
        expect(mentionsClass('.x .btn-primary::before{', 'btn-primary')).toBe(true);
        expect(mentionsClass('button.btn {', 'btn')).toBe(true);
        expect(mentionsClass('.btn-slot {', 'btn')).toBe(false);
        expect(mentionsClass('.de-btn-slot, .today-btn, .toolbar-btn {', 'btn')).toBe(false);
        expect(mentionsClass('.btn-sm {', 'btn')).toBe(false);
        expect(retiredTokensIn('<button className="btn btn-primary w-full">')).toEqual(['btn', 'btn-primary']);
        expect(retiredTokensIn("cls = `btn-danger ${x ? 'a' : ''}`")).toEqual(['btn-danger']);
        expect(retiredTokensIn('<div className="de-btn-slot event-detail-back" data-x="btn-like" />')).toEqual([]);
        expect(retiredTokensIn('// className="btn btn-primary"')).toEqual([]);
        expect(retiredTokensIn('<b className={`\n  btn btn-primary\n`} />')).toEqual(['btn', 'btn-primary']);
    });
});
